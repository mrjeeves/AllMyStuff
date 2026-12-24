export type LocalDiscovery = {
  phase: "idle" | "connecting" | "joined";
  count: number;
  error?: string;
};

export type BrowserSetup = { step: "install" | "name" | "link" | "alerts" | "done" };

// Save only a step. A reload can resume the guide, never a live claim offer.
export function setupFor(saved: unknown, joined: boolean, install: boolean, fresh: boolean): BrowserSetup {
  const step = (saved as { step?: unknown } | null)?.step;
  if (step === "done") return { step };
  const ongoing = ["name", "mesh", "connect", "install", "link", "alerts"].includes(String(step));
  if (joined) return { step: ongoing ? "alerts" : "done" };
  if (!ongoing && !fresh) return { step: "done" };
  if (install) return { step: "install" };
  if (step === "name" || step === "install" || (!ongoing && fresh)) return { step: "name" };
  return { step: "link" };
}

export interface BrowserWorkspace {
  readonly updates: {
    current: string;
    version: string;
    check: typeof import("./browser-updates").checkBrowserBuild;
    reload: typeof import("./browser-updates").reloadBrowserApp;
  };
  refreshStorage(): Promise<void>;
  refreshDevice(): Promise<void>;
  refreshCatalog(): void;
  readonly installed: boolean;
  readonly tabAccepted?: boolean;
  acceptTab?(): void;
  readonly setup: BrowserSetup;
  restartSetup(): void;
  setSetup(next: BrowserSetup): void;
  readonly suggestedName: string;
  readonly nearby: ReturnType<typeof import("./browser-nearby.svelte").nearbyDiscovery>;
  downloadUrl: string;
  addToHomeScreen?: () => void;
  observeTraffic: typeof import("./browser-traffic").observeTraffic;
  importFiles(dir: string, files: File[]): Promise<import("../tauri").LocalFileOperationResult>;
}
