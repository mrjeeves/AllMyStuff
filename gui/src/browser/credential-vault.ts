import type { Credential } from "./browser-fleet";

export type ProtectedRecord = {
  wrappingKey: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  encrypted: ArrayBuffer;
};

export type ProtectedFleet = ProtectedRecord & { format: "ams-fleet/1"; revision?: string };

const text = new TextEncoder();

// Each update commits a self-contained record in one IndexedDB transaction.
// These are non-exportable WebCrypto handles, still usable by same-origin code.
export async function sealRecord(binding: string, value: unknown): Promise<ProtectedRecord> {
  const wrappingKey = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, false, ["encrypt","decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const clear = text.encode(JSON.stringify(value));
  try {
    const encrypted = await crypto.subtle.encrypt({
      name:"AES-GCM", iv, additionalData:text.encode(binding),
    }, wrappingKey, clear);
    return { wrappingKey, iv, encrypted };
  } finally { clear.fill(0); }
}

export async function openRecord<T>(binding: string, stored: ProtectedRecord): Promise<T> {
  if (stored.wrappingKey.extractable) throw Error("Invalid credential protection.");
  const clear = new Uint8Array(await crypto.subtle.decrypt({
    name:"AES-GCM", iv:stored.iv, additionalData:text.encode(binding),
  }, stored.wrappingKey, stored.encrypted));
  try { return JSON.parse(new TextDecoder().decode(clear)); }
  finally { clear.fill(0); }
}

function fleetBinding(device: string, revision?: string) {
  return JSON.stringify(["ams-fleet/1", device, revision ?? null]);
}

export async function sealFleet(device: string, value: Credential): Promise<ProtectedFleet> {
  const record = await sealRecord(fleetBinding(device,value.revision),value);
  return { format:"ams-fleet/1", revision:value.revision, ...record };
}

export async function openFleet(device: string, stored: Credential | ProtectedFleet): Promise<Credential> {
  if (!("format" in stored)) {
    if (!stored.owner || "encrypted" in stored) throw Error("Invalid fleet record.");
    return stored;
  }
  if (stored.format !== "ams-fleet/1") throw Error("Invalid fleet protection.");
  const value = await openRecord<Credential>(fleetBinding(device,stored.revision), stored);
  if (!value.owner || value.revision !== stored.revision) throw Error("Invalid fleet revision.");
  return value;
}
