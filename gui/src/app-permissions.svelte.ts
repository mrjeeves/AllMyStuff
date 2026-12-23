import { tick } from "svelte";
import {
  type Permission,
  reviewChoices,
  type ReviewRow,
  currentChoice,
  durationOf,
  expiration,
  type Duration,
  labels,
  type Choice,
  type Policy,
  type Preferences,
} from "./app-permissions";

import type { Installation } from "./fleet-apps";

const storageKey = "ams.user-app-permissions.v1";
function read(): Preferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (parsed && ["ask", "once", "block"].includes(parsed.mode) && Array.isArray(parsed.choices)) {
      return {
        mode: parsed.mode,
        duration: durationOf(parsed.duration),
        reset: typeof parsed.reset === "string" ? parsed.reset : undefined,
        choices: parsed.choices.filter(
          (c: Choice) =>
            c &&
            Object.hasOwn(labels, c.permission) &&
            typeof c.subject === "string" &&
            typeof c.allowed === "boolean" &&
            typeof c.name === "string" &&
            typeof c.appId === "string" &&
            currentChoice(c)
        ),
      };
    }
  } catch {
    /* Never infer an allowance from unavailable storage. */
  }
  return { mode: "ask", choices: [] };
}
class Permissions {
  preferences = $state.raw<Preferences>(read());
  revision = $state(0);
  error = $state("");
  sync = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      const next = read();
      if (event.key === null || next.mode !== this.preferences.mode || next.reset !== this.preferences.reset)
        this.revision++;
      this.preferences = next;
    }
  };
  private write(next: Preferences) {
    this.error = "";
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      this.error = "Couldn’t save this change. Check device storage and try again.";
      return false;
    }
    this.preferences = next;
    return true;
  }
  // Expire open views too, including after suspend. A timer handles the
  // nearest deadline and is rescheduled before the browser timeout limit.
  watchExpiry() {
    const limits = this.preferences.choices.flatMap((c) => (typeof c.expires === "number" ? [c.expires] : []));
    if (!limits.length) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const now = Date.now();
      const choices = this.preferences.choices.filter((c) => currentChoice(c, now));
      if (choices.length !== this.preferences.choices.length) {
        this.preferences = { ...this.preferences, choices };
      } else {
        timer = setTimeout(update, Math.min(86400000, Math.max(1, Math.min(...limits) - now)));
      }
    };
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }
  setDuration(duration: Duration) {
    this.write({ ...read(), duration: durationOf(duration) });
  }
  changeDuration(choice: Choice, duration: Duration) {
    const current = read();
    this.write({
      ...current,
      choices: current.choices.map((c) =>
        c.subject === choice.subject && c.permission === choice.permission
          ? { ...c, duration, expires: expiration(duration) }
          : c
      ),
    });
  }
  setMode(mode: Policy) {
    if (
      this.preferences.mode !== mode &&
      this.write({ ...read(), mode, choices: [], reset: crypto.randomUUID() })
    )
      this.revision++;
  }
  // Only the inline view created by this navigation may consume a
  // session-only install decision. Never put it on disk or in a launch URL.
  private firstSession?: { key: string; revision: number; grants: Partial<Record<Permission, boolean>> };
  async openFirstSession(key: string, grants: Partial<Record<Permission, boolean>>, open: () => void) {
    const next = { key, revision: this.revision, grants };
    this.firstSession = next;
    try {
      open();
      await tick();
    } finally {
      if (this.firstSession === next) this.firstSession = undefined;
    }
  }
  takeFirstSession(key: string) {
    const current = this.firstSession;
    if (current && current.key === key && current.revision === this.revision) {
      this.firstSession = undefined;
      return current.grants;
    }
    return undefined;
  }
  saveReview(record: Installation, key: string, rows: ReviewRow[]) {
    this.error = "";
    const prefs = read();
    const batch = reviewChoices(prefs, record, key, rows);
    if (!batch || prefs.mode !== this.preferences.mode || prefs.reset !== this.preferences.reset) {
      this.error = "Access changed in another window. Close this review and try again.";
      return;
    }
    if (batch.saved.length) {
      // Replace expired decisions. The first match is used on the next launch.
      const keep = prefs.choices.filter(c => c.subject !== key ||
        !batch.saved.some(s => s.permission === c.permission));
      if (!this.write({ ...prefs, choices: [...keep, ...batch.saved] })) return;
    }
    return batch.temporary;
  }
  remember(choice: Choice, duration?: Duration) {
    const preferences = read();
    if (preferences.mode !== "ask") return false;
    const months = durationOf(duration ?? preferences.duration);
    choice = { ...choice, duration: months, expires: expiration(months) };
    const choices = preferences.choices.filter(
      (c) => c.subject !== choice.subject || c.permission !== choice.permission
    );
    return this.write({ ...preferences, choices: [...choices, choice] });
  }
  forget(choice?: Choice) {
    const current = read();
    if (!choice) {
      if (this.write({ ...current, choices: [], reset: crypto.randomUUID() })) this.revision++;
    } else {
      this.write({
        ...current,
        choices: current.choices.filter(
          (c) => c.subject !== choice.subject || c.permission !== choice.permission
        ),
      });
    }
  }
}
export const permissions = new Permissions();
