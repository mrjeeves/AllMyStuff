// Public policy and one-use approvals shared by the browser and native UI.
// Only the encrypted owner key stays on the authorizing device.
export const ownerPolicyId = ":security/owners";
export type Mode = "allow" | "approval" | "code" | "manager";
export type Access = { key: string; code: boolean };
export type Rules = {
  pin: string;
  scope: string;
  version: number;
  revision: string;
  previous: string;
  keys: Record<string, Access>;
  manager_keys?: Record<string, string>;
  managers: Mode;
  add: Mode;
  remove: Mode;
};
export type Operation = "dissolve" | "admit" | "remove" | "owner" | "member" | "controller" | "limited";
export type Challenge = {
  mesh?:import("./mesh-approval").MeshRequest | null;
  scope: string;
  requester: string;
  target: string;
  current: string;
  action: Operation;
  nonce: string;
  expires: number;
  mode: Mode | "owner";
  revision: string;
};
export type Proof = { signer: string; signature: string; mesh_signature?:string };
export type Envelope = Proof & { body: string };
export type Vault = { salt: string; iv: string; sealed: string; key: string };
const text = (v: string) => new TextEncoder().encode(v);
const b64 = (v: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(v)));
const bytes = (v: string) => Uint8Array.from(atob(v), (s) => s.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const curve = { name: "ECDSA", namedCurve: "P-256" };
const signing = { name: "ECDSA", hash: "SHA-256" };
const aad = (scope: string, device: string) => text(JSON.stringify(["ams-owner-key-v1", scope, device]));
async function wrapping(pin: string, salt: string) {
  if (!/^[0-9]{6,16}$/.test(pin)) throw Error("Use 6 to 16 digits for your Owner PIN.");
  const key = await crypto.subtle.importKey("raw", text(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: bytes(salt), iterations: 600000, hash: "SHA-256" },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}
export async function createOwner(
  scope: string,
  device: string,
  pin: string | CryptoKey,
  prior?: CryptoKey,
  publicKey?: string,
) {
  if (!scope || !device) throw Error("Wait for your fleet to connect.");
  const salt = b64(random(24)),
    iv = b64(random(12));
  const kek = typeof pin !== "string" ? pin : await wrapping(pin, salt);
  const pair = prior && publicKey ? null : await crypto.subtle.generateKey(curve, true, ["sign", "verify"]);
  const key = pair ? b64(await crypto.subtle.exportKey("raw", pair.publicKey)) : publicKey!;
  const sealed = b64(
    await crypto.subtle.wrapKey("pkcs8", pair?.privateKey ?? prior!, kek, {
      name: "AES-GCM",
      iv: bytes(iv),
      additionalData: aad(scope, device),
    }),
  );
  return { salt, iv, sealed, key };
}
export async function unlockOwner(
  scope: string,
  device: string,
  vault: Vault,
  pin: string | CryptoKey,
  rewrap = false,
) {
  const kek = typeof pin !== "string" ? pin : await wrapping(pin, vault.salt);
  try {
    return await crypto.subtle.unwrapKey(
      "pkcs8",
      bytes(vault.sealed),
      kek,
      { name: "AES-GCM", iv: bytes(vault.iv), additionalData: aad(scope, device) },
      curve,
      rewrap,
      ["sign"],
    );
  } catch {
    throw Error("Couldn’t unlock this owner key. Check the Owner PIN.");
  }
}
// The public policy contains only the digest. The PIN envelope is sent
// directly between verified owners. Each owner wraps a unique signing key.
export type OwnerWrap = { salt: string; iv: string; sealed: string; recoveryIV: string; recovery: string };
function rawKey(raw: Uint8Array<ArrayBuffer>) {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["wrapKey", "unwrapKey"]);
}
const params = (scope: string, iv: string, usage: string) => ({
  name: "AES-GCM",
  iv: bytes(iv),
  additionalData: text(JSON.stringify(["ams-owner-v2", scope, usage])),
});
export async function wrapId(w: OwnerWrap) {
  return b64(
    await crypto.subtle.digest(
      "SHA-256",
      text(JSON.stringify([w.salt, w.iv, w.sealed, w.recoveryIV, w.recovery])),
    ),
  );
}
export async function preparePin(scope: string, pin: string, master?: CryptoKey) {
  const salt = b64(random(24)),
    iv = b64(random(12)),
    recoveryIV = b64(random(12)),
    secret = random(32);
  const key =
    master ??
    (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["wrapKey", "unwrapKey"]));
  const sealed = b64(
    await crypto.subtle.wrapKey("raw", key, await wrapping(pin, salt), params(scope, iv, "pin")),
  );
  const recovery = b64(
    await crypto.subtle.wrapKey("raw", key, await rawKey(secret), params(scope, recoveryIV, "file")),
  );
  const wrap = { salt, iv, sealed, recoveryIV, recovery };
  const id = await wrapId(wrap);
  return {
    id,
    wrap,
    file: JSON.stringify({ format: "ams.owner-recovery/v1", scope, id, secret: b64(secret) }),
  };
}
export async function openPin(scope: string, wrap: OwnerWrap, input: string, file = false, rotate = false) {
  try {
    let key: CryptoKey;
    if (file) {
      if (input.length > 2048) throw Error();
      const record = JSON.parse(input);
      if (
        record.format !== "ams.owner-recovery/v1" ||
        record.scope !== scope ||
        record.id !== (await wrapId(wrap))
      )
        throw Error();
      key = await rawKey(bytes(record.secret));
    } else key = await wrapping(input, wrap.salt);
    return await crypto.subtle.unwrapKey(
      "raw",
      bytes(file ? wrap.recovery : wrap.sealed),
      key,
      params(scope, file ? wrap.recoveryIV : wrap.iv, file ? "file" : "pin"),
      { name: "AES-GCM" },
      rotate,
      ["wrapKey", "unwrapKey"],
    );
  } catch {
    throw Error(file ? "Choose the current Owner PIN recovery file for this fleet." : "Check the Owner PIN.");
  }
}
export function readRules(value: unknown, scope: string): Rules {
  const body = (value as Envelope)?.body;
  if (typeof body === "string" && body.length <= 7900) {
    const p: Rules = JSON.parse(body);
    if (
      p?.scope === scope &&
      typeof p.pin === "string" &&
      bytes(p.pin).length === 32 &&
      Number.isInteger(p.version) &&
      p.version > 0 &&
      p.version <= 4294967295 &&
      typeof p.revision === "string" &&
      p.revision.length === 36 &&
      typeof p.previous === "string" &&
      p.keys &&
      !Array.isArray(p.keys) &&
      typeof p.keys === "object" &&
      Object.keys(p.keys).length > 0 &&
      Object.keys(p.keys).length <= 32 &&
      Object.entries(p.keys).every(
        ([id, k]) =>
          id.length > 0 &&
          id.length <= 128 &&
          typeof k?.code === "boolean" &&
          typeof k.key === "string" &&
          bytes(k.key).length === 65 &&
          bytes(k.key)[0] === 4,
      ) &&
      (p.manager_keys === undefined ||
        (!!p.manager_keys &&
          typeof p.manager_keys === "object" &&
          !Array.isArray(p.manager_keys) &&
          Object.keys(p.manager_keys).length <= 32 &&
          Object.entries(p.manager_keys).every(
            ([id, key]) =>
              id.length > 0 &&
              id.length <= 128 &&
              !Object.hasOwn(p.keys, id) &&
              typeof key === "string" &&
              bytes(key).length === 65 &&
              bytes(key)[0] === 4,
          ))) &&
      new Set([...Object.values(p.keys).map((k) => k.key), ...Object.values(p.manager_keys ?? {})]).size ===
        Object.keys(p.keys).length + Object.keys(p.manager_keys ?? {}).length &&
      [p.add, p.remove, p.managers].every(
        (v) =>
          v === "allow" ||
          v === "manager" ||
          v === "approval" ||
          (v === "code" && Object.values(p.keys).some((k) => k.code)),
      )
    )
      return p;
  }
  throw Error("Cannot read the fleet’s owner policy. Update AMS.");
}
export function approvalMode(p: Rules, role: string, action: Operation): Mode | "owner" {
  if (role === "owner" || action === "owner" || action === "dissolve") return "owner";
  if (
    role === "controller" ||
    action === "controller" ||
    action === "limited" ||
    (role === "limited" && action === "member")
  )
    return p.managers;
  return action === "admit" ? p.add : p.remove;
}
export function needsWarning(p: Rules, device: string) {
  return !p.keys[device]?.code && Object.values(p.keys).filter((v) => v.code).length >= 2;
}
const signed = (domain: "approval" | "owners", body: string) => text("ams-" + domain + "-v1\n" + body);
export async function prove(
  key: CryptoKey,
  signer: string,
  domain: "approval" | "owners",
  body: string,
): Promise<Proof> {
  return { signer, signature: b64(await crypto.subtle.sign(signing, key, signed(domain, body))) };
}
export async function checkProof(
  key: string,
  domain: "approval" | "owners",
  body: string,
  signature: string,
) {
  try {
    const pub = await crypto.subtle.importKey("raw", bytes(key), curve, false, ["verify"]);
    return await crypto.subtle.verify(signing, pub, bytes(signature), signed(domain, body));
  } catch {
    return false;
  }
}
export async function validUpdate(
  scope: string,
  actor: string,
  value: unknown,
  previous: unknown,
  local: boolean,
) {
  try {
    const { body, signer, signature } = value as Envelope;
    const p = readRules(value, scope);
    if (!scope || signer !== actor) return false;
    const old = previous ? readRules(previous, scope) : undefined;
    if (old) {
      if (!local && (previous as Envelope).body === body && (previous as Envelope).signature === signature)
        return true;
      if (
        p.version <= old.version ||
        (local && (p.previous !== old.revision || p.version !== old.version + 1))
      )
        return false;
    } else if (local && (p.version !== 1 || p.previous || Object.keys(p.keys).length !== 1)) return false;
    const k = (old ?? p).keys[signer];
    return !!k && p.keys[signer]?.key === k.key && (await checkProof(k.key, "owners", body, signature));
  } catch {
    return false;
  }
}
// The six digits unlock a single request on the originating authenticator.
// No seed, reusable code verifier or decrypted key travels with the policy.
export class CodeWindow {
  private end = 0;
  private expires = 0;
  private attempts = 0;
  private key?: CryptoKey;
  private code = "";
  start(key: CryptoKey, now = Date.now()) {
    this.clear();
    this.key = key;
    this.end = now + 90000;
    this.tick(now);
  }
  clear() {
    this.key = undefined;
    this.end = this.expires = this.attempts = 0;
    this.code = "";
  }
  tick(now = Date.now()) {
    if (now >= this.end || now < this.end - 90000) this.clear();
    if (this.key && now >= this.expires) {
      let n: number;
      do {
        n = crypto.getRandomValues(new Uint32Array(1))[0];
      } while (n >= 4294000000);
      this.code = String(n % 1000000).padStart(6, "0");
      this.expires = Math.min(this.end, now + 30000);
    }
    return { digits: this.code, left: Math.max(0, Math.ceil((this.expires - now) / 1000)) };
  }
  use(value: string, now = Date.now()) {
    const { digits } = this.tick(now);
    if (!digits) return;
    if (value !== digits) {
      if (++this.attempts >= 5) this.clear();
      return;
    }
    const key = this.key;
    this.clear();
    return key;
  }
}
export function parseChallenge(
  body: string,
  scope: string,
  p: Rules,
  peer: string,
  now = Date.now(),
): Challenge {
  if (typeof body !== "string" || body.length > 18000) throw Error("Invalid request.");
  const c: Challenge = JSON.parse(body);
  if (
    c.scope !== scope ||
    scope !== p.scope ||
    c.revision !== p.revision ||
    c.requester !== peer ||
    typeof c.target !== "string" ||
    !c.target ||
    c.target.length > 128 ||
    typeof c.nonce !== "string" ||
    c.nonce.length < 22 ||
    c.nonce.length > 64 ||
    !["limited", "member", "controller", "owner", "new"].includes(c.current) ||
    !["limited", "controller", "member", "owner", "remove", "admit", "dissolve"].includes(c.action) ||
    (c.action === "dissolve" && (c.requester !== c.target || c.current !== "owner")) ||
    !Number.isSafeInteger(c.expires) ||
    c.expires <= now ||
    c.expires > now + 150000 ||
    c.mode === "allow" ||
    c.mode !== approvalMode(p, c.current, c.action)
  )
    throw Error("Approval is stale or invalid.");
  return c;
}
