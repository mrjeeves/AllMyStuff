import { readClient, type Installation } from "./fleet-apps";

// Private to the fleet installation. Not part of exports or forwarded cards.
export type WebSource = { instance: string; url: string; identity: string; start: string; digest: string };
export function webUrl(raw: string) {
  if (typeof raw !== "string" || !/^https:\/\//i.test(raw) || raw.includes("@"))
    throw Error("Enter a public HTTPS address.");
  return readClient({ kind: "browser", server: false, url: raw }).url!;
}

export function webPage(record: Installation, raw: string) {
  const url = webUrl(raw.trim());
  if (!record.app.client?.url || new URL(url).origin !== new URL(record.app.client.url).origin)
    throw Error("Choose a page from this app’s website.");
  return url;
}

export function readSource(value: unknown, record: Installation): WebSource | undefined {
  try {
    const w = value as WebSource;
    if (
      !w ||
      !record.instance ||
      record.instance !== w.instance ||
      record.source !== "own" ||
      typeof w.digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(w.digest) ||
      (!record.app.page?.bundle && record.app.client?.url !== w.start)
    )
      return;
    const url = webUrl(w.url),
      identity = webUrl(w.identity),
      start = webUrl(w.start);
    if ([identity, start].some((x) => new URL(x).origin !== new URL(url).origin)) return;
    return { instance: w.instance, url, identity, start, digest: w.digest };
  } catch {
    return;
  }
}
