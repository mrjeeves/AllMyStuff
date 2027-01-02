// The fleet distributes a verifier, never the PIN or the recovery secret.
// This protects the AMS interface. A local administrator can inspect storage.
export const policyId = ":security/policy";
export const failurePrefix = ":security/failure/";
export const idleOptions = [0, 1, 2, 5, 10, 15, 30, 60];
export const blockOptions = [1, 5, 10, 15, 30, 60, 240, 1440];
export const initialOptions = { idle: 30, attempts: 5, minutes: 5, screen: false, camera: false };
export type Options = typeof initialOptions & { screenLock?:boolean };
export type Policy = Options & { id: string; salt: string; verifier: string; recovery: string };
export type Attempt = { failures: number; until: number; locked: boolean; active: number };
export type PinAction = "save" | "change" | "remove" | "fleetKey" | "security" | "app";
export const pinActions = {
  save: "Save settings",
  change: "Change PIN",
  remove: "Remove PIN",
  security: "Open Security",
  app: "Unlock an app",
  fleetKey: "Access fleet key",
};
export type Failure = {
  action?: PinAction;
  policy?: string;
  id: string;
  device: string;
  source: string;
  at: number;
  attempts: number;
  until: number;
  details: string[];
  evidence: string;
  images: string[];
};
export const validPin = (value: string) => /^[0-9]{4,12}$/.test(value);
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const bytes = (s: string) => new TextEncoder().encode(s);
const digest = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(s))));
const isDigest = (s: unknown) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export function validOptions(o: Options) {
  return (
    Number.isInteger(o.attempts) &&
    o.attempts >= 4 &&
    o.attempts <= 12 &&
    idleOptions.includes(o.idle) &&
    blockOptions.includes(o.minutes) &&
    typeof o.screen === "boolean" &&
    (o.screenLock===undefined || typeof o.screenLock==="boolean") &&
    typeof o.camera === "boolean"
  );
}
export function isPolicy(data: unknown): data is Policy {
  const p = data as Policy;
  return (
    !!p &&
    isDigest(p.id) &&
    isDigest(p.salt) &&
    isDigest(p.verifier) &&
    isDigest(p.recovery) &&
    validOptions(p)
  );
}
async function derive(pin: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", bytes(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: bytes(salt),
      iterations: 600000,
    },
    key,
    256
  );
  return hex(new Uint8Array(bits));
}
export async function createPin(pin: string, options: Options) {
  if (!validPin(pin) || !validOptions(options)) throw Error("Check PIN and lock settings.");
  const salt = random(),
    id = random(),
    secret = random();
  const file = JSON.stringify({ format: "ams.recovery/v1", id, secret });
  return {
    file,
    policy: { ...options, id, salt, verifier: await derive(pin, salt), recovery: await digest(secret) },
  };
}
export async function verify(policy: Policy, input: string, recovery = false) {
  if (!recovery) return validPin(input) && (await derive(input, policy.salt)) === policy.verifier;
  try {
    if (input.length > 1024) return false;
    const key = JSON.parse(input);
    return (
      key.format === "ams.recovery/v1" &&
      key.id === policy.id &&
      isDigest(key.secret) &&
      (await digest(key.secret)) === policy.recovery
    );
  } catch {
    return false;
  }
}
export function failed(policy: Options, before: Attempt, now: number): Attempt {
  if (before.until > now) return before;
  const failures = before.failures + 1;
  const lockout = failures >= policy.attempts;
  return {
    ...before,
    failures: lockout ? 0 : failures,
    locked: true,
    until: lockout ? now + policy.minutes * 60000 : 0,
  };
}
export function expired(policy: Options, attempt: Attempt, now: number) {
  return (
    attempt.locked ||
    attempt.until > now ||
    (!!policy.idle && (now < attempt.active || now - attempt.active >= policy.idle * 60000))
  );
}
export function readIncident(value: unknown, actor: string): Failure | null {
  const v = value as Failure;
  if (
    !v ||
    v.source !== actor ||
    (v.action !== undefined && !["save","change","remove","fleetKey","security","app"].includes(v.action)) ||
    (v.policy !== undefined && (typeof v.policy !== "string" || v.policy.length > 128)) ||
    typeof v.device !== "string" ||
    v.device.length > 100 ||
    typeof v.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(v.id) ||
    !Number.isSafeInteger(v.at) ||
    !Number.isSafeInteger(v.attempts) ||
    !Number.isSafeInteger(v.until) ||
    typeof v.evidence !== "string" ||
    !Array.isArray(v.details) ||
    !v.details.every((x) => typeof x === "string") ||
    !Array.isArray(v.images) ||
    !v.images.every((s) => typeof s === "string" && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(s))
  )
    return null;
  return v;
}
