/**
 * What Trace keeps on this device: the last answer to every page it read, files it showed, and changes that wait for a
 * connection. It lives in the browser's IndexedDB; without one (a private window, a test) it lives in memory.
 */

export interface Answer {
  /** `${account} ${workspace} ${path}` */
  id: string;
  /** The answer as it came, so a big board isn't copied more than it must be. */
  text: string;
  at: number;
}

export interface KeptFile { id: string; blob: Blob; at: number }

/** A change made on this device that the server doesn't have yet. */
export interface Change {
  /** The order they were made in. */
  n?: number;
  /** Sent along, so a change that arrives twice is made once. */
  key: string;
  account: string;
  workspace: string;
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  /** A file, for an attachment. */
  file?: Blob;
  at: number;
  /** What each changed field was when it was changed here, to notice that someone else changed it too. */
  base?: Record<string, unknown>;
  /** The number and id it goes by here until the server gives it real ones. */
  tempNumber?: number;
  tempId?: string;
  /** What to call it in the list, such as "SHOP-12". */
  about: string;
  /** Why it could not be saved; it waits for the person. */
  error?: string;
  /** Fields a teammate changed meanwhile, with their value; it waits for the person. */
  clash?: { field: string; mine: unknown; theirs: unknown }[];
}

/** What something made here is called now that the server has it. */
export interface Renamed { from: string; to: string }

type Table = 'answers' | 'files' | 'changes' | 'renamed';
interface Rows { answers: Answer; files: KeptFile; changes: Change; renamed: Renamed }
const KEY: Record<Table, string> = { answers: 'id', files: 'id', changes: 'n', renamed: 'from' };

export interface Store {
  get<T extends Table>(table: T, key: string | number): Promise<Rows[T] | undefined>;
  all<T extends Table>(table: T): Promise<Rows[T][]>;
  keys(table: Table): Promise<(string | number)[]>;
  put<T extends Table>(table: T, row: Rows[T]): Promise<void>;
  remove(table: Table, key: string | number): Promise<void>;
  clear(table: Table): Promise<void>;
}

export function memoryStore(): Store {
  const tables: Record<Table, Map<string | number, unknown>> = { answers: new Map(), files: new Map(), changes: new Map(), renamed: new Map() };
  let next = 1;
  return {
    get: async (t, k) => structuredClone(tables[t].get(k)) as never,
    all: async (t) => [...tables[t].values()].map((r) => structuredClone(r)) as never,
    keys: async (t) => [...tables[t].keys()],
    put: async (t, row) => {
      const r = row as unknown as Record<string, string | number>;
      if (t === 'changes') r.n ??= next++;
      tables[t].set(r[KEY[t]], structuredClone(r));
    },
    remove: async (t, k) => void tables[t].delete(k),
    clear: async (t) => tables[t].clear(),
  };
}

const done = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function browserStore(): Promise<Store> {
  const open = indexedDB.open('trace-offline', 1);
  open.onupgradeneeded = () => {
    for (const t of Object.keys(KEY) as Table[]) open.result.createObjectStore(t, { keyPath: KEY[t], autoIncrement: t === 'changes' });
  };
  const db = await done(open);
  // Another tab with a newer Trace may need to change the tables.
  db.onversionchange = () => db.close();
  const table = (t: Table, mode: IDBTransactionMode) => db.transaction(t, mode).objectStore(t);
  return {
    get: (t, k) => done(table(t, 'readonly').get(k)),
    all: (t) => done(table(t, 'readonly').getAll()),
    keys: (t) => done(table(t, 'readonly').getAllKeys()) as Promise<(string | number)[]>,
    put: async (t, row) => {
      const key = await done(table(t, 'readwrite').put(row));
      if (t === 'changes') (row as Change).n ??= key as number;
    },
    remove: async (t, k) => void (await done(table(t, 'readwrite').delete(k))),
    clear: async (t) => void (await done(table(t, 'readwrite').clear())),
  };
}

let opened: Promise<Store> | null = null;
export const store = (): Promise<Store> => (opened ??= (typeof indexedDB === 'undefined' ? Promise.resolve(memoryStore()) : browserStore()).catch(() => memoryStore()));
/** For tests: start with nothing. */
export const resetStore = () => (opened = Promise.resolve(memoryStore()));
