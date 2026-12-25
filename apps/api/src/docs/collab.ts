import { HttpException, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type Document, Hocuspocus } from '@hocuspocus/server';
import crossws from 'crossws/adapters/node';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import * as Y from 'yjs';
import { accessFor } from '../access/access.guard.js';
import { memberOf, principalFromToken, roleAtLeast } from '../auth/auth.guard.js';
import { DbService } from '../db/db.service.js';

/** Where browsers open the live editing socket. */
export const COLLAB_PATH = '/v1/collab';
/** The largest live document kept, and the largest message a browser may send. */
export const MAX_LIVE_BYTES = 8 * 1024 * 1024;
/** Sent to every editor of a page whose live draft was replaced by a save from elsewhere. */
export const RESET_MESSAGE = 'reset';
/** How often open connections are checked again, so a removed person or an ended role stops seeing the page. */
const RECHECK_MS = 15_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who is on a live connection, worked out when it signs in. */
export interface CollabContext {
  pageId: string;
  actor: string;
  /** Works out again what this connection may do; throws when it may no longer be here. */
  recheck?: () => ReturnType<typeof authorize>;
}

/** Thrown to a browser that asks for a page whose live draft is not there yet (or was just reset). */
export class NotSeededError extends Error {
  constructor() {
    super('this page has no live draft yet; open it again');
  }
}

/**
 * Checks who may join a page's live editing. Viewers, and members without "Edit work items" in
 * the page's project, may watch but not change it. Documents are named by the page's id.
 */
export async function authorize(db: DbService, documentName: string, token: string): Promise<{ readOnly: boolean; context: CollabContext }> {
  if (!UUID.test(documentName)) throw new Error('unknown page');
  const principal = await principalFromToken(db, token);
  const { rows } = await db.query(
    'SELECT p.workspace_id, p.key FROM doc_pages d JOIN projects p ON p.id = d.project_id WHERE d.id = $1',
    [documentName],
  );
  if (!rows[0]) throw new Error('unknown page');
  const membership = await memberOf(db, rows[0].workspace_id, principal);
  const access = await accessFor(db, membership.workspaceId, membership.userId, rows[0].key);
  if (!access?.permissions.includes('browse')) throw new Error('unknown page');
  const canEdit = roleAtLeast(membership.role, 'member') && access.permissions.includes('edit_items');
  return { readOnly: !canEdit, context: { pageId: documentName, actor: principal.actor } };
}

/** Rejects a seed that is not a Yjs update, or is too large. */
export function checkLiveState(state: Uint8Array): void {
  if (state.byteLength > MAX_LIVE_BYTES) throw new Error('the live draft is too large');
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
  } finally {
    doc.destroy();
  }
}

/**
 * Live co-editing of Docs pages (Hocuspocus on the API's own HTTP server, so it needs no other
 * service). Each page's shared draft is kept in `doc_pages.live`; saving a version still goes
 * through the ordinary page update, which every editor shares.
 */
@Injectable()
export class CollabService implements OnApplicationShutdown {
  private readonly log = new Logger('Collab');
  /** Documents whose draft was dropped: never stored again, and no one joins them while they unload. */
  private readonly dropped = new WeakSet<Document>();
  readonly hocuspocus: Hocuspocus<CollabContext>;
  private readonly timer = setInterval(() => void this.recheck(), RECHECK_MS).unref();

  constructor(private readonly db: DbService) {
    this.hocuspocus = new Hocuspocus<CollabContext>({
      quiet: true,
      debounce: 1500,
      maxDebounce: 10_000,
      onAuthenticate: async ({ documentName, token, connectionConfig, instance }) => {
        const doc = instance.documents.get(documentName);
        if (doc && this.dropped.has(doc)) throw new NotSeededError();
        const { readOnly, context } = await authorize(this.db, documentName, token);
        connectionConfig.readOnly = readOnly;
        return { ...context, recheck: () => authorize(this.db, documentName, token) };
      },
      onLoadDocument: async ({ documentName, document }) => {
        const { rows } = await this.db.query('SELECT live FROM doc_pages WHERE id = $1', [documentName]);
        if (!rows[0]?.live) throw new NotSeededError();
        Y.applyUpdate(document, new Uint8Array(rows[0].live));
        return document;
      },
      onStoreDocument: async ({ documentName, document }) => {
        if (this.dropped.has(document)) return;
        const state = Y.encodeStateAsUpdate(document);
        if (state.byteLength > MAX_LIVE_BYTES) {
          this.log.warn(`live draft of page ${documentName} is over ${MAX_LIVE_BYTES} bytes; not stored`);
          return;
        }
        // Only a draft that is still there is updated: a save from elsewhere may have just dropped it.
        await this.db.query('UPDATE doc_pages SET live = $2, live_at = now() WHERE id = $1 AND live IS NOT NULL', [documentName, Buffer.from(state)]);
      },
    });
  }

  /** Accepts live editing sockets on COLLAB_PATH of the API's HTTP server. */
  attach(server: Server): void {
    const ws = crossws({
      serverOptions: { maxPayload: MAX_LIVE_BYTES },
      hooks: {
        open: (peer) => {
          const connection = this.hocuspocus.handleConnection(peer.websocket as never, peer.request as Request);
          (peer as unknown as { _collab: typeof connection })._collab = connection;
          (peer.websocket as { on?: (e: string, f: () => void) => void }).on?.('pong', () => connection.touch());
        },
        message: (peer, message) => (peer as unknown as { _collab?: { handleMessage(m: Uint8Array): void } })._collab?.handleMessage(message.uint8Array()),
        close: (peer, event) => (peer as unknown as { _collab?: { handleClose(e: unknown): void } })._collab?.handleClose({ code: event.code, reason: event.reason }),
        error: (_peer, error) => this.log.warn(`socket error: ${error}`),
      },
    });
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (new URL(req.url ?? '/', 'http://x').pathname !== COLLAB_PATH) return;
      ws.handleUpgrade(req, socket, head).catch((e) => {
        this.log.warn(`upgrade failed: ${e}`);
        socket.destroy();
      });
    });
  }

  /**
   * Starts a page's live draft from the editor's first copy of it, unless another editor already
   * did. Returns whether this one was used.
   */
  async seed(pageId: string, state: Uint8Array): Promise<boolean> {
    checkLiveState(state);
    const { rowCount } = await this.db.query(
      'UPDATE doc_pages SET live = $2, live_at = now() WHERE id = $1 AND live IS NULL', [pageId, Buffer.from(state)],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Drops a page's live draft after it was saved from elsewhere (Markdown mode, a restore, a
   * Confluence sync, deleting it). Its editors are told, and reopen the page from the saved version.
   */
  async drop(pageId: string): Promise<void> {
    const doc = this.hocuspocus.documents.get(pageId);
    if (doc) {
      this.dropped.add(doc);
      doc.broadcastStateless(RESET_MESSAGE);
    }
    await this.db.query('UPDATE doc_pages SET live = NULL, live_at = NULL WHERE id = $1 AND live IS NOT NULL', [pageId]);
    if (doc) this.hocuspocus.closeConnections(pageId);
  }

  /** Closes the connections of people who lost access, and lets the others edit or only watch, as they now may. */
  async recheck(): Promise<void> {
    for (const doc of this.hocuspocus.documents.values()) {
      for (const c of doc.getConnections()) {
        const again = (c.context as CollabContext).recheck;
        if (!again) continue;
        try {
          c.readOnly = (await again()).readOnly;
          continue;
        } catch (e) {
          // A database that is away for a moment is no reason to throw everyone out.
          if (!(e instanceof HttpException) && (e as Error).message !== 'unknown page') continue;
        }
        c.close();
      }
    }
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    this.hocuspocus.flushPendingStores();
    await this.hocuspocus.destroy();
  }
}
