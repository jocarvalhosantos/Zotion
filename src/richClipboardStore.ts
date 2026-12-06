import type { ContentBlock } from "./model";

export interface RichClipboardEntry {
  id: string;
  createdAt: string;
  blocks: ContentBlock[];
}

const DATABASE_NAME = "workspace-lab-clipboard-v1";
const STORE_NAME = "rich-copies";
const DATABASE_VERSION = 1;
const MAX_ENTRIES = 50;

function openDatabase(): Promise<IDBDatabase> {
  if (!("indexedDB" in window)) return Promise.reject(new Error("O armazenamento local não está disponível neste navegador."));

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir o armazenamento local do clipboard."));
    request.onblocked = () => reject(new Error("Feche outras abas deste espaço e tente novamente."));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao salvar a cópia no navegador."));
    transaction.onabort = () => reject(transaction.error ?? new Error("O salvamento da cópia foi cancelado."));
  });
}

/** Persists a rich copy so it survives a page reload (F5). Failures are silent: the in-memory copy still works for this session. */
export async function saveRichCopy(copyId: string, blocks: ContentBlock[]): Promise<void> {
  const entry: RichClipboardEntry = { id: copyId, createdAt: new Date().toISOString(), blocks };
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const completed = transactionComplete(transaction);
    const store = transaction.objectStore(STORE_NAME);
    store.put(entry);
    const all = store.getAll() as IDBRequest<RichClipboardEntry[]>;
    let stale: string[] = [];
    all.onsuccess = () => {
      stale = [...all.result].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(MAX_ENTRIES)
        .map((item) => item.id);
      if (stale.length > 0) stale.forEach((id) => store.delete(id));
    };
    all.onerror = () => { /* pruning is best-effort */ };
    await completed;
  } finally {
    database.close();
  }
}

export async function loadRichCopy(copyId: string): Promise<ContentBlock[] | undefined> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const completed = transactionComplete(transaction);
    const request = transaction.objectStore(STORE_NAME).get(copyId) as IDBRequest<RichClipboardEntry | undefined>;
    const entry = await new Promise<RichClipboardEntry | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível ler a cópia do clipboard."));
    });
    await completed;
    return entry?.blocks;
  } finally {
    database.close();
  }
}
