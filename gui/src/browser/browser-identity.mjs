const databaseName = "allmystuff-browser";
const storeName = "identity";
const identityKey = "current";
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";

export const sha256 = async value =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

export function base32(bytes) {
  let bits = 0;
  let buffer = 0;
  let output = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += alphabet[(buffer >>> bits) & 31];
    }
  }
  if (bits) output += alphabet[(buffer << (5 - bits)) & 31];
  return output;
}

function openIdentityDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function useIdentityStore(mode, operation) {
  const database = await openIdentityDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(request.error ?? transaction.error);
    });
  } finally {
    database.close();
  }
}

export function loadBrowserIdentity() {
  return useIdentityStore("readonly", store => store.get(identityKey));
}

export async function describeBrowserIdentity(identity) {
  const bytes = new Uint8Array(await crypto.subtle.exportKey("raw", identity.publicKey));
  const id = base32(bytes);
  // MyOwnMesh uses the first five hex characters of SHA-256 over the base32 ID.
  const hash = await sha256(id);
  const suffix = Array.from(hash.subarray(0, 3), byte => byte.toString(16).padStart(2, "0"))
    .join("").slice(0, 5).toUpperCase();
  return { name: identity.name, id, displayId: id + "-" + suffix };
}

export function renameBrowserIdentity(name, { keepSuggested = false } = {}) {
  const clean = name.trim();
  if (!clean || clean.length > 64) throw new Error("Enter a device name of up to 64 characters.");
  return useIdentityStore("readwrite", store => {
    const request = store.get(identityKey);
    request.addEventListener("success", () => {
      const current = request.result;
      // A second tab may have already chosen a different name. Accepting the
      // default must never overwrite a more recent explicit choice.
      if (!current || (keepSuggested && !current.suggested)) return;
      store.put({ ...current, name: clean, suggested: false }, identityKey);
    });
    return request;
  }).then(previous => {
    if (!previous) throw new Error("Create a browser device first.");
    if (keepSuggested && !previous.suggested) return previous;
    return { ...previous, name: clean, suggested: false };
  });
}

export async function createBrowserIdentity(name, { suggested = false } = {}) {
  const existing = await loadBrowserIdentity();
  if (existing) return existing;

  // IndexedDB stores CryptoKey objects directly. Keep the signing key exportable
  // so a later, explicit backup can carry this identity to another browser.
  const { publicKey, privateKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const identity = { name, publicKey, privateKey, suggested };
  try {
    await useIdentityStore("readwrite", store => store.add(identity, identityKey));
    return identity;
  } catch (error) {
    // Two tabs can try to create the first identity. Use the one that committed.
    if (error?.name !== "ConstraintError") throw error;
    const winner = await loadBrowserIdentity();
    if (!winner) throw error;
    return winner;
  }
}


export function loadLastBrowserMesh() {
  return useIdentityStore("readonly", store => store.get("last-mesh"));
}

export function rememberBrowserMesh({ mesh, relay }) {
  return useIdentityStore("readwrite", store => store.put({ mesh, relay }, "last-mesh"));
}

export function base32Bytes(value, size) {
  if (typeof value !== "string" || value.length !== Math.ceil(size * 8 / 5)) {
    throw new Error("Invalid MyOwnMesh key.");
  }
  const bytes = new Uint8Array(size);
  let bits = 0;
  let buffer = 0;
  let index = 0;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit === -1) throw new Error("Invalid MyOwnMesh key.");
    buffer = (buffer << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >>> bits) & 255;
    }
  }
  if (base32(bytes) !== value) throw new Error("Invalid MyOwnMesh key.");
  return bytes;
}
