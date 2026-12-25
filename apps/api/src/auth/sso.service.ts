import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { SAML } from '@node-saml/node-saml';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { AuditService } from '../audit/audit.service.js';
import { DbService } from '../db/db.service.js';
import { AuthService, issueToken, SESSION_DAYS } from './auth.service.js';
import { hashToken } from './crypto.js';
import { identityFromAssertion, samlFromEnv, type SamlConfig } from './saml.js';
import {
  authorizationUrl,
  domainAllowed,
  expectedIssuer,
  identityFromClaims,
  isSso,
  providersFromEnv,
  randomSecret,
  type Identity,
  type ProviderConfig,
} from './sso.js';

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

/** Sign-in requests and finished sign-ins live this long. */
const STATE_MINUTES = 10;
const CODE_SECONDS = 60;

/** Where the web app lives; the provider sends people back to `${PUBLIC_URL}/v1/auth/sso/<id>/callback`. */
export const publicUrl = () => (process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, '');

const back = (hash: Record<string, string>) => `${publicUrl()}/#${new URLSearchParams(hash)}`;

/** Trace's name at a SAML provider, which is also where its metadata is, and where answers go. */
const samlEntityId = () => `${publicUrl()}/v1/auth/sso/saml/metadata`;
const samlCallbackUrl = () => `${publicUrl()}/v1/auth/sso/saml/callback`;
/** Sent along with a SAML request and handed back with its answer: the answer to something we asked. */
const ASKED = 'trace';

/** A sign-in that failed in a way the person should be told about. */
export class SsoError extends Error {}

/**
 * Loaded only when SAML is set up. It is an older (CommonJS) library: `default` has all of it both in development and
 * in the packed API, which has no named parts.
 */
const samlLibrary = async () => (await import('@node-saml/node-saml')).default;

@Injectable()
export class SsoService implements OnModuleInit {
  private readonly log = new Logger('SSO');
  private readonly discovery = new Map<string, { at: number; doc: Discovery; jwks: ReturnType<typeof createRemoteJWKSet> }>();

  /** The browser of the SAML request being saved, or of the one just answered: the library passes on neither. */
  private readonly samlBrowser = new AsyncLocalStorage<{ hash: string | null }>();

  private samlConfig: SamlConfig | null = null;
  private saml: SAML | null = null;

  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  /** The SAML library is only loaded on servers that use it: it takes about 15 MB. */
  async onModuleInit() {
    try {
      this.samlConfig = samlFromEnv();
      if (this.samlConfig) this.saml = await this.samlClient(this.samlConfig);
    } catch (err) {
      this.log.error(`SAML sign-in is off: ${(err as Error).message}`);
    }
  }

  providers() {
    const all: { id: string; name: string }[] = [...providersFromEnv(), ...(this.saml && this.samlConfig ? [this.samlConfig] : [])];
    return all.map((p) => ({ id: p.id, name: p.name }));
  }

  private provider(id: string): ProviderConfig {
    const p = providersFromEnv().find((x) => x.id === id);
    if (!p) throw new NotFoundException(`${id} sign-in is not set up on this server`);
    return p;
  }

  private async metadata(p: ProviderConfig) {
    const cached = this.discovery.get(p.issuer);
    if (cached && Date.now() - cached.at < 3600e3) return cached;
    const res = await fetch(`${p.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new SsoError(`could not reach ${p.name} (${res.status})`);
    const doc = (await res.json()) as Discovery;
    const entry = { at: Date.now(), doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) };
    this.discovery.set(p.issuer, entry);
    return entry;
  }

  /**
   * Starts a sign-in: remembers state, nonce and PKCE verifier, and returns the provider URL. `browser` is the secret
   * in the browser's cookie. Only the browser that started a sign-in can finish it (`redeem`), so nobody can be sent a
   * link that signs them in to someone else's account.
   */
  async start(providerId: string, browser: string, loginHint?: string): Promise<string> {
    if (providerId === 'saml') return this.samlStart(browser);
    const p = this.provider(providerId);
    const { doc } = await this.metadata(p);
    const state = randomSecret(), nonce = randomSecret(), verifier = randomSecret();
    await this.db.query(`DELETE FROM sso_requests WHERE expires_at < now()`);
    await this.db.query(
      `INSERT INTO sso_requests (kind, secret_hash, provider, nonce, verifier, expires_at, browser_hash)
       VALUES ('state', $1, $2, $3, $4, now() + make_interval(mins => $5), $6)`,
      [hashToken(state), p.id, nonce, verifier, STATE_MINUTES, hashToken(browser)],
    );
    return authorizationUrl(doc.authorization_endpoint, p, {
      redirectUri: `${publicUrl()}/v1/auth/sso/${p.id}/callback`, state, nonce, verifier, loginHint,
    });
  }

  /**
   * The provider sent the person back. Checks state, swaps the code for tokens, verifies
   * the ID token, finds or links the account, and returns where to send the browser:
   * the web app with a one-time code, or with an error to show.
   */
  async callback(providerId: string, q: { code?: string; state?: string; error?: string; error_description?: string }) {
    try {
      const p = this.provider(providerId);
      if (q.error) throw new SsoError(q.error_description || q.error);
      if (!q.code || !q.state) throw new SsoError('the sign-in response was incomplete; try again');
      const { rows } = await this.db.query(
        `DELETE FROM sso_requests WHERE kind = 'state' AND secret_hash = $1 AND provider = $2 AND expires_at > now()
         RETURNING nonce, verifier, browser_hash`,
        [hashToken(q.state), p.id],
      );
      if (!rows[0]) throw new SsoError('this sign-in link expired or was already used; try again');

      const claims = await this.exchange(p, q.code, rows[0].verifier, rows[0].nonce);
      return await this.finish(p, identityFromClaims(p, claims as Record<string, unknown>), rows[0].browser_hash);
    } catch (err) {
      return this.failed(providerId, err);
    }
  }

  /** Sends the browser to the web app with a one-time code for the account that signed in. */
  private async finish(p: { id: string; name: string }, who: Identity, browserHash: string | null) {
    const { accountId, passwordEnded } = await this.accountFor(p, who);
    const code = randomSecret();
    await this.db.query(
      `INSERT INTO sso_requests (kind, secret_hash, provider, account_id, expires_at, browser_hash)
       VALUES ('code', $1, $2, $3, now() + make_interval(secs => $4), $5)`,
      [hashToken(code), p.id, accountId, CODE_SECONDS, browserHash],
    );
    return back({ sso_code: code, ...(passwordEnded ? { sso_password_ended: '1' } : {}) });
  }

  private failed(providerId: string, err: unknown) {
    const message = err instanceof SsoError || err instanceof NotFoundException ? err.message : 'sign-in failed; try again';
    if (!(err instanceof SsoError)) this.log.error(`${providerId} sign-in failed: ${err}`);
    return back({ sso_error: message });
  }

  /**
   * The checks on a SAML response: signed by the provider, meant for this server, in time, and the
   * answer to a request this server made, which is then used up.
   */
  private async samlClient(c: SamlConfig): Promise<SAML> {
    const { SAML, ValidateInResponseTo } = await samlLibrary();
    const requests = `sso_requests WHERE kind = 'state' AND provider = 'saml' AND secret_hash = $1 AND expires_at > now()`;
    const value = (rows: { nonce: string }[]) => rows[0]?.nonce ?? null;
    return new SAML({
      entryPoint: c.url, idpIssuer: c.issuer, idpCert: c.certs,
      issuer: samlEntityId(), audience: samlEntityId(), callbackUrl: samlCallbackUrl(),
      // Providers sign the assertion, the whole response, or both. One is enough, and none is refused.
      wantAssertionsSigned: false, wantAuthnResponseSigned: false,
      validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: STATE_MINUTES * 60_000,
      rejectReplayedAssertions: false, // a response answers one request, and that request works once
      acceptedClockSkewMs: 60_000,
      identifierFormat: null, disableRequestedAuthnContext: true, // how people sign in there is the provider's to decide
      generateUniqueId: () => `_${randomSecret()}`,
      cacheProvider: {
        saveAsync: async (id, at) => {
          await this.db.query(`DELETE FROM sso_requests WHERE expires_at < now()`);
          await this.db.query(
            `INSERT INTO sso_requests (kind, secret_hash, provider, nonce, expires_at, browser_hash)
             VALUES ('state', $1, 'saml', $2, now() + make_interval(mins => $3), $4)`,
            [hashToken(id), at, STATE_MINUTES, this.samlBrowser.getStore()?.hash ?? null],
          );
          return { value: at, createdAt: Date.now() };
        },
        getAsync: async (id) => {
          const { rows } = await this.db.query(`SELECT nonce, browser_hash FROM ${requests}`, [hashToken(id)]);
          const store = this.samlBrowser.getStore();
          if (store && rows[0]) store.hash = rows[0].browser_hash;
          return value(rows);
        },
        consumeAsync: async (id) => value((await this.db.query(`DELETE FROM ${requests} RETURNING nonce`, [hashToken(id)])).rows),
        removeAsync: async (id) => (id ? value((await this.db.query(`DELETE FROM ${requests} RETURNING nonce`, [hashToken(id)])).rows) : null),
      },
    });
  }

  private samlOn() {
    if (!this.saml || !this.samlConfig) throw new NotFoundException('SAML sign-in is not set up on this server');
    return { saml: this.saml, config: this.samlConfig };
  }

  private samlStart(browser: string) {
    return this.samlBrowser.run({ hash: hashToken(browser) }, () => this.samlOn().saml.getAuthorizeUrlAsync(ASKED, undefined, {}));
  }

  /** The provider posted its answer. Returns where to send the browser, as `callback` does. */
  async samlCallback(response: string, browser: () => string, relayState?: string) {
    try {
      const { saml, config } = this.samlOn();
      // Opened from the provider's own list of apps: nothing here asked for it, so ask now.
      if (relayState !== ASKED && !Buffer.from(response, 'base64').toString('utf8').includes('InResponseTo')) return await this.samlStart(browser());
      const asked: { hash: string | null } = { hash: null };
      const { profile } = await this.samlBrowser.run(asked, () => saml.validatePostResponseAsync({ SAMLResponse: response })).catch((err: Error) => {
        this.log.warn(`SAML response refused: ${err.message}`);
        throw new SsoError(`the answer from ${config.name} could not be accepted; try again, or ask your admin to look at the server log`);
      });
      if (!profile) throw new SsoError(`${config.name} did not say who you are`);
      return await this.finish(config, identityFromAssertion(config, profile), asked.hash);
    } catch (err) {
      return this.failed('saml', err);
    }
  }

  /** What the provider needs to know about this server, as a file it can read. */
  async samlMetadata(): Promise<string> {
    this.samlOn();
    const { generateServiceProviderMetadata } = await samlLibrary();
    return generateServiceProviderMetadata({ issuer: samlEntityId(), callbackUrl: samlCallbackUrl(), identifierFormat: null, wantAssertionsSigned: true });
  }

  private async exchange(p: ProviderConfig, code: string, verifier: string, nonce: string): Promise<JWTPayload> {
    const { doc, jwks } = await this.metadata(p);
    const res = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, code_verifier: verifier,
        redirect_uri: `${publicUrl()}/v1/auth/sso/${p.id}/callback`,
        client_id: p.clientId, client_secret: p.clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id_token?: string; error_description?: string };
    if (!res.ok || !body.id_token) throw new SsoError(`${p.name} refused the sign-in: ${body.error_description ?? res.status}`);

    // Signature, audience and expiry first, then the issuer (which may name the tenant) and nonce.
    const { payload } = await jwtVerify(body.id_token, jwks, { audience: p.clientId, clockTolerance: 60 }).catch(() => {
      throw new SsoError(`${p.name} sent a sign-in token that did not verify`);
    });
    if (payload.iss !== expectedIssuer(doc.issuer, payload as Record<string, unknown>)) throw new SsoError(`${p.name} sent a token from another issuer`);
    if (payload.nonce !== nonce) throw new SsoError('the sign-in token does not match this sign-in; try again');
    return payload;
  }

  /** Finds the account for a verified identity, linking or creating one when allowed. */
  private async accountFor(p: { id: string; name: string }, who: Identity): Promise<{ accountId: string; passwordEnded: boolean }> {
    if (!who.subject) throw new SsoError(`${p.name} did not say who you are`);
    if (who.email && !domainAllowed(who.email)) throw new SsoError(`${who.email} is not allowed to sign in to this server`);

    return this.db.tx(async (tx) => {
      const linked = await tx.query(
        `UPDATE sso_identities SET last_used_at = now(), email = COALESCE($3, email) WHERE provider = $1 AND subject = $2
         RETURNING account_id`,
        [p.id, who.subject, who.email],
      );
      if (linked.rows[0]) return { accountId: linked.rows[0].account_id as string, passwordEnded: false };

      if (!who.email || !who.emailTrusted) {
        throw new SsoError(
          p.id === 'microsoft'
            ? 'Microsoft did not confirm this email. Ask your admin to set SSO_MICROSOFT_TENANT to your organization.'
            : p.id === 'saml'
              ? `${p.name} did not send your email address. Ask your admin to add it to what the provider sends.`
              : `${p.name} did not confirm this email address`,
        );
      }
      let { rows: acc } = await tx.query('SELECT id FROM accounts WHERE email = $1', [who.email]);
      if (!acc[0]) {
        if (!(await this.auth.maySignUp(tx))) throw new SsoError(`there is no account for ${who.email}; ask an admin to invite you`);
        const name = who.name || who.email.split('@')[0];
        ({ rows: acc } = await tx.query('INSERT INTO accounts (email, name) VALUES ($1, $2) RETURNING id', [who.email, name]));
        const ws = await this.auth.addWorkspace(tx, { id: acc[0].id, email: who.email, name }, `${name}'s workspace`);
        await this.audit.record({ accountId: acc[0].id, actor: who.email, action: 'auth.signup', details: { method: p.id } }, tx);
        await this.audit.record(
          { workspaceId: ws.id, accountId: acc[0].id, actor: who.email, action: 'workspace.created', target: ws.name }, tx,
        );
      }
      const passwordEnded = await this.auth.proveEmail(tx, acc[0].id);
      await tx.query(
        `INSERT INTO sso_identities (provider, subject, account_id, email, last_used_at) VALUES ($1, $2, $3, $4, now())`,
        [p.id, who.subject, acc[0].id, who.email],
      );
      await this.audit.record(
        { accountId: acc[0].id, actor: who.email, action: 'auth.sso_linked', target: p.name, details: { provider: p.id, passwordEnded } }, tx,
      );
      return { accountId: acc[0].id as string, passwordEnded };
    });
  }

  /** The web app swaps the one-time code from the redirect for a session. */
  async redeem(code: string, browser: string | null) {
    const { rows } = await this.db.query(
      `DELETE FROM sso_requests r USING accounts a
       WHERE r.kind = 'code' AND r.secret_hash = $1 AND r.expires_at > now() AND r.browser_hash = $2 AND a.id = r.account_id
       RETURNING r.provider, a.id, a.email, a.name`,
      [hashToken(code), browser && hashToken(browser)],
    );
    if (!rows[0]) throw new UnauthorizedException('this sign-in expired, was already used or was started in another browser; try again');
    const a = rows[0];
    const session = await issueToken(this.db, {
      accountId: a.id, kind: 'session', name: 'web', days: SESSION_DAYS, authMethod: a.provider,
    });
    await this.audit.record({ accountId: a.id, actor: a.email, action: 'auth.sso_login', details: { provider: a.provider } });
    return {
      token: session.token, expiresAt: session.expires_at,
      account: { id: a.id, email: a.email, name: a.name }, workspaces: await this.auth.workspacesOf(a.id, a.provider),
    };
  }

  /** Owners turn "require single sign-on" on or off for their workspace. */
  async setRequired(ws: { workspaceId: string; authMethod: string | null }, required: boolean) {
    if (required && !this.providers().length) throw new BadRequestException('set up Google, Microsoft or SAML sign-in on the server first');
    if (required && !isSso(ws.authMethod)) {
      throw new ForbiddenException('sign in with single sign-on first, so turning this on does not lock you out');
    }
    const { rows } = await this.db.query(
      `UPDATE workspaces SET sso_required = $2 WHERE id = $1 RETURNING sso_required`,
      [ws.workspaceId, required],
    );
    await this.audit.record({ workspaceId: ws.workspaceId, action: 'workspace.sso_required_changed', details: { required } });
    return { ssoRequired: rows[0].sso_required };
  }
}
