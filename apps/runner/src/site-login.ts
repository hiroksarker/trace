import type { BrowserContextOptions, Page, Response } from 'playwright-core';

/** What the browser is asked for before a site opens at all: HTTP authentication, common on staging sites. */
export interface SiteLogin { site: string; username: string; password: string }

/**
 * The login for a new browser context. It is bound to one site, so no other server that asks gets it.
 * A site that sends http on to https is asked for under https.
 */
export async function credentials(login?: SiteLogin): Promise<BrowserContextOptions['httpCredentials']> {
  if (!login) return undefined;
  const site = new URL(login.site);
  let { origin } = site;
  if (site.protocol === 'http:') {
    // Without the login: this only looks where the address leads.
    const end = await fetch(site, { signal: AbortSignal.timeout(10_000) }).then(async (r) => (await r.body?.cancel(), new URL(r.url)), () => site);
    if (end.hostname === site.hostname) origin = end.origin;
  }
  return { username: login.username, password: login.password, origin };
}

const says = (host: string) => `${host} asks the browser for a user and a password before it opens. Add them to the environment, under "Login the browser asks for", or check the ones that are there.`;

/** Opens an address. When the site asks for a login that is missing or wrong, the error says so. */
export async function open(page: Page, url: URL, timeout: number): Promise<Response | null> {
  let asked = '';
  // Chromium shows no response for one that has an empty body, only an error that could be anything.
  const listen = (r: Response) => {
    if (r.status() === 401 && r.headers()['www-authenticate'] && r.request().isNavigationRequest() && r.frame() === page.mainFrame()) asked = new URL(r.url()).host;
  };
  page.on('response', listen);
  let failed: Error | null = null;
  const res = await page.goto(url.toString(), { waitUntil: 'load', timeout }).catch((e: Error) => ((failed = e), null));
  page.off('response', listen);
  if (failed && (failed as Error).message.includes('ERR_INVALID_AUTH_CREDENTIALS')) asked ||= url.host;
  if (asked && (failed || res?.status() === 401)) throw new AskedForLogin(says(asked));
  if (failed) throw failed;
  return res;
}
export class AskedForLogin extends Error {}
