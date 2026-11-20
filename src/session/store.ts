import { parseSession, SessionError, type Session } from "./serialize";

/**
 * Sessions live in IndexedDB rather than localStorage: edited payloads can be large, and
 * localStorage's few megabytes per origin run out after a handful of busy sessions.
 * One session per dump, keyed by fingerprint; saving again replaces it.
 */
const DB_NAME = "queuepeek";
const DB_VERSION = 1;
const STORE = "sessions";

export const MAX_SESSIONS = 20;

export type SessionSummary = {
  key: string;
  source: string;
  savedAt: string;
  jobCount: number;
  edited: number;
  included: number;
  overrides: number;
};

export type SessionList = {
  sessions: SessionSummary[];
  /** Keys of stored entries that no longer parse. They are left in place for the operator to delete. */
  corrupt: string[];
};

export function summarizeSession(session: Session): SessionSummary {
  return {
    key: session.fingerprint,
    source: session.source,
    savedAt: session.savedAt,
    jobCount: session.jobCount,
    edited: session.edits.filter((edit) => edit.text !== null).length,
    included: session.edits.filter((edit) => edit.included).length,
    overrides: session.overrides.length,
  };
}

/** Newest first; ISO timestamps sort correctly as text. */
export function recentFirst(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
}

/** Keys to delete so only the newest `max` sessions remain. */
export function keysToPrune(sessions: SessionSummary[], max = MAX_SESSIONS): string[] {
  return recentFirst(sessions)
    .slice(max)
    .map((session) => session.key);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed."));
  });
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new SessionError("This browser has no IndexedDB, so sessions cannot be stored."));
  }
  const open = indexedDB.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE)) {
      open.result.createObjectStore(STORE);
    }
  };
  return request(open);
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await request(run(db.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    db.close();
  }
}

async function readAll(): Promise<{ key: string; value: unknown }[]> {
  const [keys, values] = await Promise.all([
    withStore("readonly", (store) => store.getAllKeys()),
    withStore("readonly", (store) => store.getAll()),
  ]);
  return keys.map((key, index) => ({ key: String(key), value: values[index] }));
}

export async function listSessions(): Promise<SessionList> {
  const list: SessionList = { sessions: [], corrupt: [] };
  for (const { key, value } of await readAll()) {
    try {
      list.sessions.push(summarizeSession(parseSession(value)));
    } catch {
      list.corrupt.push(key);
    }
  }
  list.sessions = recentFirst(list.sessions);
  return list;
}

/** Throws `SessionError` when the stored entry is missing or corrupt. */
export async function loadSession(key: string): Promise<Session> {
  const value = await withStore("readonly", (store) => store.get(key));
  if (value === undefined) {
    throw new SessionError("That session is no longer stored.");
  }
  return parseSession(value);
}

export async function saveSession(session: Session): Promise<void> {
  await withStore("readwrite", (store) => store.put(session, session.fingerprint));
  const { sessions } = await listSessions();
  await Promise.all(keysToPrune(sessions).map(deleteSession));
}

export async function deleteSession(key: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(key));
}
