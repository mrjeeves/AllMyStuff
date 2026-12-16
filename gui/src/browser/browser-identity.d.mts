export function useIdentityStore(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown>;

export function base32Bytes(value: unknown, size: number): Uint8Array;
