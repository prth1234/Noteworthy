import type { SyncQueueEntry } from "./syncQueue";

export interface BrowserWorkspace<T> {
  library: T;
  queue: SyncQueueEntry[];
  account: string | null;
}

const STORE = "workspace";
const KEY = "library";
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("noteworthy", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function readBrowserWorkspace<T>(): Promise<BrowserWorkspace<T> | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result as BrowserWorkspace<T> | undefined);
    request.onerror = () => reject(request.error);
  });
}

export async function writeBrowserWorkspace<T>(workspace: BrowserWorkspace<T>): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    // Persist the library and its corresponding outbox in a single transaction.
    const transaction = db.transaction(STORE, "readwrite", { durability: "strict" });
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore(STORE).put(workspace, KEY);
  });
}
