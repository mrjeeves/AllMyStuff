import type { Challenge, Proof, Rules } from "./owner-security";

export type MeshRequest = { at: number; mode: string; payload: string };
export type MeshSigner = (request: MeshRequest) => Promise<Proof>;
export type MeshPolicy = Pick<Rules, "keys" | "manager_keys" | "add" | "remove" | "managers">;
export function meshPolicy(p: Rules): MeshPolicy {
  return {
    keys: p.keys,
    ...(Object.keys(p.manager_keys ?? {}).length ? { manager_keys: p.manager_keys } : {}),
    add: p.add,
    remove: p.remove,
    managers: p.managers,
  };
}
function canonical(x: unknown): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.keys(x)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonical((x as Record<string, unknown>)[k]))
      .join(",") +
    "}"
  );
}
const stale = "Mesh approval changed. Refresh Security and review the action again.";
function read(r: MeshRequest) {
  const now = Date.now() / 1000;
  if (
    !Number.isSafeInteger(r.at) ||
    r.at < now - 121 ||
    r.at > now + 30 ||
    typeof r.payload !== "string" ||
    r.payload.length > 1024 * 1024
  )
    throw Error(stale);
  const a = JSON.parse(r.payload);
  if (!Array.isArray(a) || JSON.stringify(a) !== r.payload) throw Error(stale);
  return a;
}
async function sign(key: CryptoKey, request: MeshRequest) {
  const bytes = new TextEncoder().encode(request.payload);
  const result = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, bytes);
  return btoa(String.fromCharCode(...new Uint8Array(result)));
}
export async function signPolicy(p: Rules, device: string, key: CryptoKey, r: MeshRequest) {
  const a = read(r);
  if (
    a.length !== 7 ||
    a[0] !== "mom-owner-policy-v1" ||
    a[1] !== p.scope ||
    a[2] !== device ||
    a[3] !== r.at ||
    typeof a[4] !== "string" ||
    !Array.isArray(a[5]) ||
    canonical(a[6]) !== canonical(meshPolicy(p))
  )
    throw Error(stale);
  return { signer: device, signature: await sign(key, r) };
}
export function validateMeshAction(p: Rules, c: Challenge, r: MeshRequest) {
  const a = read(r);
  const mode = c.mode === "owner" ? "approval" : c.mode;
  const target = c.target;
  const edit =
    c.action === "remove"
      ? { kind: "evict", target }
      : c.action === "member"
        ? { kind: "role_revoke", target }
        : { kind: "role_grant", target, role: c.action === "admit" ? "member" : c.action };
  if (
    c.action === "dissolve" ||
    a.length !== 12 ||
    a[0] !== "mom-owner-approval-v1" ||
    a[1] !== p.scope ||
    canonical(a[3]) !== canonical(meshPolicy(p)) ||
    a[5] !== c.requester ||
    a[9] !== r.at ||
    canonical(a[10]) !== canonical(edit) ||
    a[11] !== mode ||
    r.mode !== mode
  )
    throw Error(stale);
}
export async function signMeshAction(key: CryptoKey, p: Rules, c: Challenge) {
  if (!c.mesh) return {};
  validateMeshAction(p, c, c.mesh);
  return { mesh_signature: await sign(key, c.mesh) };
}
