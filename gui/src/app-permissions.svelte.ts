import { labels, type Choice, type Policy, type Preferences } from "./app-permissions";

const storageKey = "ams.user-app-permissions.v1";
function read(): Preferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (parsed && ["ask", "once", "block"].includes(parsed.mode) && Array.isArray(parsed.choices)) {
      return {
        mode: parsed.mode,
        reset: typeof parsed.reset === "string" ? parsed.reset : undefined,
        choices: parsed.choices.filter(
          (c: Choice) =>
            c &&
            Object.hasOwn(labels, c.permission) &&
            typeof c.subject === "string" &&
            typeof c.allowed === "boolean" &&
            typeof c.name === "string" &&
            typeof c.appId === "string"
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
  setMode(mode: Policy) {
    if (this.preferences.mode !== mode && this.write({ mode, choices: [], reset: crypto.randomUUID() }))
      this.revision++;
  }
  remember(choice: Choice) {
    const preferences = read();
    if (preferences.mode !== "ask") return false;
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
