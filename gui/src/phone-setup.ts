// A v2 QR opens a one-use meeting place. Only explicit approval of the
// authenticated phone may send a claim. Older PCs also need a PIN.
// Keep the payload out of URLs, logs and browser history.
export const lifetime = 5 * 60_000;

// Before pairing we only know the platform running setup. iPadOS can
// present a desktop Mac user agent. Keep this guess editable in the UI.
export function suggestedPhone(client: Pick<Navigator, "userAgent" | "platform">): "iphone" | "android" {
  if (/Android/i.test(client.userAgent)) return "android";
  return /iPhone|iPad|iPod|Macintosh|MacIntel/i.test(client.userAgent + " " + client.platform)
    ? "iphone" : "android";
}

export function phoneInvite(owner: string, now = Date.now()) {
  if (!/^[a-z2-7]{52}$/.test(owner)) throw new Error("Wait for this PC to connect.");
  const random = crypto.getRandomValues(new Uint8Array(16));
  const nonce = Array.from(random, byte => byte.toString(16).padStart(2, "0")).join("");
  return "ams:phone:v2:" + owner + ":" + nonce + ":" + (now + lifetime);
}

export function readInvite(text: string, now = Date.now()) {
  const match = /^ams:phone:v[12]:([a-z2-7]{52}):[a-f0-9]{32}:(\d{13})$/.exec(text);
  if (!match) throw new Error("On your PC, open Add device and scan the private QR beside your Connect Number.");
  const until = Number(match[2]);
  if (until <= now) throw new Error("That code expired. On your PC, choose New code.");
  if (until > now + lifetime + 30_000) throw new Error("Check the time on both devices, then try again.");
  return { owner: match[1], until: Math.min(until, now + lifetime), legacy: text.startsWith("ams:phone:v1:") };
}

export type PhoneRequest = { id: string; name: string; number: string };
export type PhoneReview = { number: string; close(): void; approve(peer: string): Promise<void> };

// For v1 invitations from an older PC only.
export function phonePin() {
  const word = new Uint32Array(1);
  do { crypto.getRandomValues(word); } while (word[0] >= 4_294_000_000);
  return (word[0] % 1_000_000).toString().padStart(6, "0");
}

export async function claimFor(text: string, digits?: string, now = Date.now()) {
  const { legacy } = readInvite(text, now);
  if (legacy ? !/^\d{6}$/.test(digits ?? "") : digits !== undefined) throw new Error("Check the phone invitation.");
  // Only the QR supplies this secret. Never use a public Connect Number as a claim code.
  const input = new TextEncoder().encode(legacy ? text + "." + digits : text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  // Frozen AMS claim format, 16 bytes in unpadded RFC 4648 base32.
  let bits = 0, buffer = 0, code = "";
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  for (const byte of hash.subarray(0, 16)) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += alphabet[(buffer >>> bits) & 31];
    }
  }
  return code + alphabet[(buffer << (5 - bits)) & 31];
}

/** Same base32 alphabet and 128-bit length as claim_code_from_bytes. */
export function phoneId(input: string) {
  const value = input.replace(/[-\s]/g, "").toLowerCase();
  return /^[a-z2-7]{25}[aeimquy4]$/.test(value) ? value : "";
}
