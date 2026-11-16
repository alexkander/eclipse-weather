const DB_NAME = 'eclipse-weather';
const DB_VERSION = 4;

export const STORES = {
  provinces: 'provinces',
  places: 'places',
  forecasts: 'forecasts',
  partialForecasts: 'partialForecasts',
  pins: 'pins',
  settings: 'settings',
  sessions: 'sessions',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

export const FORECAST_DAY_INDEX = 'byDay';

let connection: Promise<IDBDatabase> | null = null;

type LegacyRecord = Record<string, unknown>;

function selectionFromLegacy(record: LegacyRecord): LegacyRecord {
  const { provinceId, neighborIds, withNeighbours, ...rest } = record;
  if (Array.isArray(record.provinceIds)) return rest;
  const ids = [
    ...(typeof provinceId === 'number' ? [provinceId] : []),
    ...(Array.isArray(neighborIds) ? neighborIds.filter((id): id is number => typeof id === 'number') : []),
  ];
  return { ...rest, provinceIds: [...new Set(ids)] };
}

function migrateSelections(transaction: IDBTransaction): void {
  const sessions = transaction.objectStore(STORES.sessions);
  sessions.openCursor().onsuccess = (event) => {
    const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!cursor) return;
    cursor.update(selectionFromLegacy(cursor.value));
    cursor.continue();
  };
  const settings = transaction.objectStore(STORES.settings);
  settings.openCursor().onsuccess = (event) => {
    const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!cursor) return;
    cursor.update(selectionFromLegacy(cursor.value));
    cursor.continue();
  };
  const provinces = transaction.objectStore(STORES.provinces);
  provinces.openCursor().onsuccess = (event) => {
    const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!cursor) return;
    if ('neighborIds' in cursor.value) {
      const { neighborIds, ...rest } = cursor.value as LegacyRecord;
      cursor.update(rest);
    }
    cursor.continue();
  };
}

function upgrade(db: IDBDatabase, oldVersion: number, transaction: IDBTransaction): void {
  if (!db.objectStoreNames.contains(STORES.provinces)) db.createObjectStore(STORES.provinces, { keyPath: 'osmId' });
  if (!db.objectStoreNames.contains(STORES.places)) db.createObjectStore(STORES.places, { keyPath: 'provinceId' });
  if (!db.objectStoreNames.contains(STORES.forecasts)) {
    const forecasts = db.createObjectStore(STORES.forecasts, { keyPath: ['day', 'provinceId'] });
    forecasts.createIndex(FORECAST_DAY_INDEX, 'day');
  }
  if (!db.objectStoreNames.contains(STORES.partialForecasts)) {
    const partial = db.createObjectStore(STORES.partialForecasts, { keyPath: ['day', 'provinceId'] });
    partial.createIndex(FORECAST_DAY_INDEX, 'day');
  }
  if (!db.objectStoreNames.contains(STORES.pins)) db.createObjectStore(STORES.pins, { keyPath: 'id' });
  if (!db.objectStoreNames.contains(STORES.settings)) db.createObjectStore(STORES.settings);
  if (!db.objectStoreNames.contains(STORES.sessions)) db.createObjectStore(STORES.sessions, { keyPath: 'id' });
  if (oldVersion > 0 && oldVersion < 3) migrateSelections(transaction);
}

export function openDatabase(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => upgrade(request.result, event.oldVersion, request.transaction!);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another open tab of this app'));
  });
  return connection;
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completion(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function store(name: StoreName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await openDatabase();
  return db.transaction(name, mode).objectStore(name);
}

export async function getOne<T>(name: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return promisify((await store(name, 'readonly')).get(key)) as Promise<T | undefined>;
}

export async function getAll<T>(name: StoreName): Promise<T[]> {
  return promisify((await store(name, 'readonly')).getAll()) as Promise<T[]>;
}

export async function getAllKeys(name: StoreName): Promise<IDBValidKey[]> {
  return promisify((await store(name, 'readonly')).getAllKeys());
}

export async function getAllByIndex<T>(
  name: StoreName,
  index: string,
  query: IDBValidKey | IDBKeyRange,
): Promise<T[]> {
  return promisify((await store(name, 'readonly')).index(index).getAll(query)) as Promise<T[]>;
}

export async function putOne(name: StoreName, value: unknown, key?: IDBValidKey): Promise<void> {
  const objectStore = await store(name, 'readwrite');
  objectStore.put(value, key);
  await completion(objectStore.transaction);
}

export async function putMany(name: StoreName, values: unknown[]): Promise<void> {
  const objectStore = await store(name, 'readwrite');
  values.forEach((value) => objectStore.put(value));
  await completion(objectStore.transaction);
}

export async function deleteOne(name: StoreName, key: IDBValidKey): Promise<void> {
  const objectStore = await store(name, 'readwrite');
  objectStore.delete(key);
  await completion(objectStore.transaction);
}

export async function readWrite(names: StoreName[], write: (stores: Map<StoreName, IDBObjectStore>) => void): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(names, 'readwrite');
  write(new Map(names.map((name) => [name, transaction.objectStore(name)])));
  await completion(transaction);
}

export async function replaceAll(name: StoreName, values: unknown[]): Promise<void> {
  const objectStore = await store(name, 'readwrite');
  objectStore.clear();
  values.forEach((value) => objectStore.put(value));
  await completion(objectStore.transaction);
}

export async function deleteAllLocalData(): Promise<void> {
  if (connection) {
    (await connection.catch(() => null))?.close();
    connection = null;
  }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('the app is open in another tab; close it and try again'));
  });
}
