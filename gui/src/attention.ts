import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { SvelteSet } from "svelte/reactivity";

// Keep status acknowledgements separate from notification history and
// conversations. A token identifies the condition, independent of row order.
export function attentionToken(...parts: unknown[]) {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(parts))));
}
export type Attention = {
  token: string;
  category?: keyof typeof import("./fleet-alerts").concerns;
  title: string;
  message: string;
  run: () => void;
  icon?: string;
  detail?: string;
};
export type AttentionList = { rows: Attention[]; marks: AttentionMarks };

export class AttentionMarks {
  private key: string;
  private seen = new SvelteSet<string>();
  private previous = new Set<string>();
  private changed?: (tokens:string[],seen:boolean)=>void;
  constructor(device: string, fleet: string | null, changed?: (tokens:string[],seen:boolean)=>void) {
    this.changed=changed;
    this.key = "ams.attention.seen.v1." + attentionToken(device, fleet);
    this.load();
  }
  private load() {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(this.key) ?? "[]");
      this.seen.clear();
      if (Array.isArray(saved))
        for (const token of saved)
          if (typeof token === "string" && /^[a-f0-9]{64}$/.test(token)) this.seen.add(token);
    } catch { /* Private browsing can restrict local storage. */ }
  }
  sync(event: StorageEvent) {
    if (event.key === this.key || event.key === null) this.load();
  }
  has(token: string) {
    return this.seen.has(token);
  }
  mark(tokens: string[], seen: boolean, publish=true) {
    if (tokens.length && publish) this.changed?.(tokens,seen);
    for (const token of tokens) {
      if (seen) this.seen.add(token);
      else this.seen.delete(token);
    }
    try {
      if (this.seen.size) localStorage.setItem(this.key, JSON.stringify([...this.seen].slice(-2048)));
      else localStorage.removeItem(this.key);
      return true;
    } catch { return false; }
  }
  observe(rows: Pick<Attention, "token">[]) {
    // Only retire conditions we actually saw disappear. Empty startup
    // snapshots must not discard marks before the sources have loaded.
    const live = new Set(rows.map(row => row.token));
    const expired = [...this.previous].filter(token => !live.has(token) && this.has(token));
    if (expired.length) this.mark(expired, false);
    this.previous = live;
  }
}
