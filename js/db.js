// IndexedDB wrapper: a single store -
//   rows   one per job opportunity (company + role + custom fields)
// Local-only, single device - same pattern Fraza uses for its phrases store.
// No server, no sync: this data lives only in this browser.

const DB_NAME = 'jobfile';
const DB_VERSION = 2;
const STORE_ROWS = 'rows';
const STORE_CHATS_LEGACY = 'chats';
const STORE_DOCS_LEGACY = 'documents';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROWS)) {
        const store = db.createObjectStore(STORE_ROWS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      // Older versions of this app saved chats and attached documents here
      // too. Both were dropped entirely, so those stores - and whatever old
      // data is in them - are removed on upgrade.
      if (db.objectStoreNames.contains(STORE_CHATS_LEGACY)) db.deleteObjectStore(STORE_CHATS_LEGACY);
      if (db.objectStoreNames.contains(STORE_DOCS_LEGACY)) db.deleteObjectStore(STORE_DOCS_LEGACY);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function getAll(storeName, sortKey) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => {
          const rows = req.result || [];
          if (sortKey) rows.sort((a, b) => (a[sortKey] || 0) - (b[sortKey] || 0));
          resolve(rows);
        };
        req.onerror = () => reject(req.error);
      })
  );
}

function put(storeName, record) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function del(storeName, id) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function clearStore(storeName) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function putAll(storeName, records) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        records.forEach((r) => store.put(r));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

/* ---------------- rows (opportunities) ---------------- */
export const getAllRows = () => getAll(STORE_ROWS, 'createdAt');
// Every change tells the cloud backup (js/backup.js) through a window event,
// so this file doesn't need to know about it.
const changed = () => window.dispatchEvent(new Event('tamiza:changed'));
export const putRow = (row) => put(STORE_ROWS, row).then(changed);
export const deleteRow = (id) => del(STORE_ROWS, id).then(changed);
// Used by Import (see js/exportImport.js): wipe every existing row, then
// write the freshly-imported ones, in one transaction each.
export const clearRows = () => clearStore(STORE_ROWS);
export const putAllRows = (rows) => putAll(STORE_ROWS, rows).then(changed);