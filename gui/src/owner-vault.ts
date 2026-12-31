import { isTauri, isMobile } from "./tauri";

const asBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (a: Uint8Array | ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(a)));
const utf = (s: string) => new TextEncoder().encode(s);
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const unavailable = "Cannot open this device’s protected storage. Unlock your device and try again.";

// A non-exportable key in the browser profile. The native OS key never enters JS.
async function profileKey(create: boolean): Promise<CryptoKey> {
  const fresh = create
    ? await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
    : undefined;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("ams-device-protection-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("device");
    req.onerror = () => reject(Error(unavailable));
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("device", create ? "readwrite" : "readonly");
      const store = tx.objectStore("device");
      const get = store.get("wrap");
      let key: CryptoKey | undefined;
      get.onsuccess = () => {
        key = get.result;
        if (!key && fresh) {
          store.add(fresh, "wrap");
          key = fresh;
        }
      };
      tx.oncomplete = () => {
        db.close();
        if (key) resolve(key);
        else reject(Error(unavailable));
      };
      tx.onabort = () => {
        db.close();
        reject(Error(unavailable));
      };
    };
  });
}

async function osWrap(slot: string, value: string, seal: boolean) {
  if (!isTauri()) throw Error(unavailable);
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("credential_wrap", { slot, value, seal });
}
export async function protect(slot: string, data: unknown) {
  const value = JSON.stringify(data);
  if (isTauri() && !isMobile()) return JSON.stringify({ os: await osWrap(slot, value, true) });
  const iv = random(12);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf(slot) },
    await profileKey(true),
    utf(value),
  );
  return JSON.stringify({ profile: encode(cipher), iv: encode(iv) });
}
export async function readProtected<T>(slot: string): Promise<T | undefined> {
  const raw = localStorage.getItem(slot);
  if (!raw) return;
  const data = JSON.parse(raw);
  if (typeof data?.os === "string") return JSON.parse(await osWrap(slot, data.os, false));
  if (typeof data?.profile === "string") {
    const bytes = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBytes(data.iv), additionalData: utf(slot) },
      await profileKey(false),
      asBytes(data.profile),
    );
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  // Migrate only older PIN-sealed records. Never silently replace a missing OS key.
  if (typeof data?.sealed !== "string" || typeof data?.iv !== "string") throw Error(unavailable);
  const sealed = await protect(slot, data);
  if (localStorage.getItem(slot) !== raw) throw Error(unavailable);
  localStorage.setItem(slot, sealed);
  return data;
}

export async function supportsPasskeys() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) return false;
  if (!["http:", "https:"].includes(location.protocol)) return false;
  if (location.protocol === "http:" && location.hostname !== "localhost") return false;
  const pk = PublicKeyCredential as typeof PublicKeyCredential & {
    getClientCapabilities?: () => Promise<Record<string, boolean>>;
  };
  try {
    return !!(await pk.getClientCapabilities?.())?.["extension:prf"];
  } catch {
    return false;
  }
}
type CredentialResult = PublicKeyCredential & {
  getClientExtensionResults(): AuthenticationExtensionsClientOutputs;
};
type Passkey = { id: string; salt: string; iv: string; wrapped: string; version: string };
const extension = (salt: Uint8Array) =>
  ({ prf: { eval: { first: salt } } }) as AuthenticationExtensionsClientInputs;
function result(c: CredentialResult | null) {
  return (c?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined)?.prf
    ?.results?.first;
}
async function obtain(id: string, salt: Uint8Array) {
  const c = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ id: asBytes(id), type: "public-key" }],
      userVerification: "required",
      extensions: extension(salt),
      timeout: 60000,
    },
  })) as CredentialResult | null;
  if (!c || encode(c.rawId) !== id) throw Error("Choose the passkey registered on this device.");
  return result(c);
}
async function wrappingKey(secret?: ArrayBuffer) {
  if (!secret || secret.byteLength !== 32)
    throw Error("This passkey provider does not support protected unlocking. Use the Owner PIN.");
  try {
    return await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["wrapKey", "unwrapKey"]);
  } finally {
    new Uint8Array(secret).fill(0);
  }
}
export async function makePasskey(slot: string, version: string, name: string, master: CryptoKey) {
  const salt = random(32),
    iv = random(12);
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "AllMyStuff" },
      user: { id: random(32), name: "AMS Owner · " + name, displayName: name },
      challenge: random(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: 60000,
      extensions: extension(salt),
    },
  })) as CredentialResult | null;
  if (!credential) throw Error("Passkey setup cancelled.");
  const id = encode(credential.rawId);
  const key = await wrappingKey(result(credential) ?? (await obtain(id, salt)));
  const wrapped = await crypto.subtle.wrapKey("raw", master, key, {
    name: "AES-GCM",
    iv,
    additionalData: utf(slot + version),
  });
  return protect(slot, { id, salt: encode(salt), iv: encode(iv), wrapped: encode(wrapped), version });
}
export async function openPasskey(slot: string, version: string) {
  const record = await readProtected<Passkey>(slot);
  if (!record || record.version !== version) throw Error("Use your Owner PIN to set up a passkey again.");
  const key = await wrappingKey(await obtain(record.id, asBytes(record.salt)));
  return crypto.subtle.unwrapKey(
    "raw",
    asBytes(record.wrapped),
    key,
    { name: "AES-GCM", iv: asBytes(record.iv), additionalData: utf(slot + version) },
    "AES-GCM",
    false,
    ["unwrapKey"],
  );
}
