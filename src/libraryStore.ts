const DATABASE_NAME = "zotion-library-v1";
const STORE_NAME = "library";
const DATABASE_VERSION = 1;
const RECORD_KEY = "main";

interface LibraryRecord {
  key: string;
  json: string;
  updatedAt: string;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Este navegador não suporta IndexedDB."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir o armazenamento IndexedDB."));
    request.onblocked = () => reject(new Error("Feche outras abas deste espaço e tente novamente."));
  });
}

/** Índice principal da biblioteca (workspaces, páginas, bases). Fallback: localStorage continua funcionando. */
export function supportsLibraryStore(): boolean {
  return typeof indexedDB !== "undefined";
}

export async function readLibraryJson(): Promise<string | null> {
  if (!supportsLibraryStore()) return null;
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const record = await new Promise<LibraryRecord | undefined>((resolve, reject) => {
      const request = transaction.objectStore(STORE_NAME).get(RECORD_KEY) as IDBRequest<LibraryRecord | undefined>;
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Falha ao ler a biblioteca do IndexedDB."));
    });
    return record?.json ?? null;
  } finally {
    database.close();
  }
}

export async function writeLibraryJson(json: string): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    const record: LibraryRecord = { key: RECORD_KEY, json, updatedAt: new Date().toISOString() };
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao salvar a biblioteca no IndexedDB."));
      transaction.onabort = () => reject(transaction.error ?? new Error("O salvamento no IndexedDB foi cancelado."));
      transaction.objectStore(STORE_NAME).put(record, RECORD_KEY);
    });
  } finally {
    database.close();
  }
}

export async function clearLibraryStore(): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao limpar o armazenamento IndexedDB."));
      transaction.onabort = () => reject(new Error("A limpeza do armazenamento IndexedDB foi cancelada."));
      transaction.objectStore(STORE_NAME).delete(RECORD_KEY);
    });
  } finally {
    database.close();
  }
}

// B2: histórico undo/redo por página (registro próprio, chave `undo:<workspaceId>:<pageId>`).
const UNDO_PREFIX = "undo:";

function undoKey(workspaceId: string, pageId: string): string {
  return `${UNDO_PREFIX}${workspaceId}:${pageId}`;
}

async function readRecord(key: string): Promise<LibraryRecord | undefined> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    return await new Promise((resolve, reject) => {
      const request = transaction.objectStore(STORE_NAME).get(key) as IDBRequest<LibraryRecord | undefined>;
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Falha ao ler o histórico do IndexedDB."));
    });
  } finally {
    database.close();
  }
}

export async function readPageUndoHistoryJson(workspaceId: string, pageId: string): Promise<string | null> {
  if (!supportsLibraryStore()) return null;
  const record = await readRecord(undoKey(workspaceId, pageId));
  return record?.json ?? null;
}

export async function writePageUndoHistoryJson(workspaceId: string, pageId: string, json: string): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    const record: LibraryRecord = { key: undoKey(workspaceId, pageId), json, updatedAt: new Date().toISOString() };
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao salvar o histórico no IndexedDB."));
      transaction.onabort = () => reject(new Error("O salvamento do histórico no IndexedDB foi cancelado."));
      transaction.objectStore(STORE_NAME).put(record, record.key);
    });
  } finally {
    database.close();
  }
}

export async function deletePageUndoHistory(workspaceId: string, pageId: string): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao excluir o histórico do IndexedDB."));
      transaction.onabort = () => reject(new Error("A exclusão do histórico no IndexedDB foi cancelada."));
      transaction.objectStore(STORE_NAME).delete(undoKey(workspaceId, pageId));
    });
  } finally {
    database.close();
  }
}

// C2: snapshots de páginas públicas (registro próprio, chave `public:<token>`).
const PUBLIC_PREFIX = "public:";

export async function readPublicSnapshotJson(token: string): Promise<string | null> {
  if (!supportsLibraryStore()) return null;
  const record = await readRecord(`${PUBLIC_PREFIX}${token}`);
  return record?.json ?? null;
}

export async function writePublicSnapshotJson(token: string, json: string): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    const record: LibraryRecord = { key: `${PUBLIC_PREFIX}${token}`, json, updatedAt: new Date().toISOString() };
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao publicar a página no IndexedDB."));
      transaction.onabort = () => reject(new Error("A publicação no IndexedDB foi cancelada."));
      transaction.objectStore(STORE_NAME).put(record, record.key);
    });
  } finally {
    database.close();
  }
}

export async function deletePublicSnapshot(token: string): Promise<void> {
  if (!supportsLibraryStore()) return;
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao revogar a página pública."));
      transaction.onabort = () => reject(new Error("A revogação no IndexedDB foi cancelada."));
      transaction.objectStore(STORE_NAME).delete(`${PUBLIC_PREFIX}${token}`);
    });
  } finally {
    database.close();
  }
}

export async function listPublicSnapshots(): Promise<{ token: string; json: string }[]> {
  if (!supportsLibraryStore()) return [];
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const records = await new Promise<LibraryRecord[]>((resolve, reject) => {
      const request = transaction.objectStore(STORE_NAME).getAll() as IDBRequest<LibraryRecord[]>;
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error ?? new Error("Falha ao listar as páginas públicas do IndexedDB."));
    });
    return records.filter((record) => record.key.startsWith(PUBLIC_PREFIX)).map((record) => ({ token: record.key.slice(PUBLIC_PREFIX.length), json: record.json }));
  } finally {
    database.close();
  }
}

/** Todos os registros de undo (chaves com o prefixo `undo:`), para hidratação no load. */
export async function listPageUndoHistory(): Promise<{ key: string; json: string }[]> {
  if (!supportsLibraryStore()) return [];
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const records = await new Promise<LibraryRecord[]>((resolve, reject) => {
      const request = transaction.objectStore(STORE_NAME).getAll() as IDBRequest<LibraryRecord[]>;
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error ?? new Error("Falha ao listar o histórico do IndexedDB."));
    });
    return records.filter((record) => record.key.startsWith(UNDO_PREFIX)).map((record) => ({ key: record.key, json: record.json }));
  } finally {
    database.close();
  }
}
