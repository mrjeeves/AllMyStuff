import type { Capability, InventorySummary } from "../types";

export interface BrowserIdentity {
  chatFleet?: {key: string; signature: string};
  name: string;
  suggested?: boolean;
  claimable?: boolean;
  fleetId?: string;
  owner?: string;
  fleetName?: string;
  screenFor?: (peer: string) => Capability | undefined;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}
export interface BrowserIdentityInfo {
  name: string;
  id: string;
  displayId: string;
}
export interface BrowserDevice {
  dataProtection?: "hybrid_tls" | "classical";
  id: string;
  name: string;
  hostname?: string;
  appVersion?: string;
  app?: boolean;
  runtime?: string;
  presence?: unknown;
  summary?: InventorySummary;
  capabilities?: Capability[];
  features?: string[];
  owner?: string;
  fleetName?: string;
  fleetOwner?: string;
}
export interface BrowserMeshAddress {
  mesh: string;
  label?: string;
  relay: string;
  relays?: string[];
  publicFallback?: boolean;
  denylist?: string[];
  iceServers?: RTCIceServer[];
}
export interface MeshHistory {
  active: BrowserMeshAddress | null;
  enabled: BrowserMeshAddress[];
  last?: BrowserMeshAddress;
  meshes: BrowserMeshAddress[];
}
export interface BrowserMeshSession {
  setVenues(config: BrowserMeshAddress): void;
  close(message?: string): void;
  rename(name: string): void;
  reconnectPeer(peer: string): boolean;
  probe(peer: string): Promise<number>;
  sendChannel(peer: string, channel: string, payload: unknown): boolean;
  sendMeshFrame(peer: string, frame: Record<string, unknown>): boolean;
  prunePeers(allow: (peer: string) => boolean): void;
  setProfile(update: Pick<BrowserIdentity, "chatFleet" | "claimable" | "owner" | "fleetId" | "fleetName">): void;
  publishPresence(peer: string, capabilities?: Capability[]): void;
  hasPeer(peer: string): boolean;
  isBrowser(peer: string): boolean;
  callSender(peer: string, kind: "video" | "audio"): RTCRtpSender | undefined;
  receiver(peer: string, kind: "video" | "audio", callLane?: number): RTCRtpReceiver | undefined;
  canSendMedia(peer: string): boolean;
}
export function createBrowserIdentity(name: string, options?: { suggested?: boolean }): Promise<BrowserIdentity>;
export function loadBrowserIdentity(): Promise<BrowserIdentity | undefined>;
export function renameBrowserIdentity(name: string, options?: { keepSuggested?: boolean }): Promise<BrowserIdentity>;
export function describeBrowserIdentity(identity: BrowserIdentity): Promise<BrowserIdentityInfo>;
export function browserMeshConfig(name: string, venue: string): BrowserMeshAddress & { iceServers: RTCIceServer[] };
export function browserMeshKey(config: BrowserMeshAddress): string;
export function loadBrowserMeshHistory(): Promise<MeshHistory>;
export function saveBrowserMeshSelection(config: BrowserMeshAddress, enabled: boolean): Promise<MeshHistory>;
export function forgetBrowserPeer(config: BrowserMeshAddress, peer: string): Promise<unknown>;
export function forgetBrowserMesh(config: BrowserMeshAddress): Promise<MeshHistory>;
export function loadBrowserRoster(config: BrowserMeshAddress): Promise<BrowserDevice[]>;
export function mergeBrowserRoster(roster: Map<string, BrowserDevice>, peers: BrowserDevice[]): BrowserDevice[];
export function rememberBrowserPeers(config: BrowserMeshAddress, peers: BrowserDevice[]): Promise<unknown>;
export function joinBrowserMesh(
  config: BrowserMeshAddress & { iceServers: RTCIceServer[] },
  identity: BrowserIdentity & BrowserIdentityInfo & { capabilities?: Capability[] },
  events: {
    onStatus(state: "connecting" | "joined" | "idle", detail: string): void;
    /** Keep a saved mesh alive through signaling loss, even with no peers. */
    onRetry?(detail: string): void;
    /** Foreground admission checks leave the current RTC links intact. */
    onReady?(ready: boolean): void;
    onDevices(devices: BrowserDevice[]): void;
    onLatency?(peer: string, ms: number): void;
    onChannel(peer: string, channel: string, message: unknown): void;
    onMeshFrame?(peer: string, frame: { kind: string; [key: string]: unknown }): void;
  },
  options?: { directPeers?: string[]; local?: "nearby"; targetPeer?: string; mode?: "announce" | "answer"; allowPeer?: (peer: string) => boolean; denial?: (peer: string) => object | undefined },
): BrowserMeshSession;
