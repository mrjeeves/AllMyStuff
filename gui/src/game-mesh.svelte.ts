import { gameNetworkPhrase } from "./network-phrase";

// This prefix is outside the JSON grammar used by the sandboxed page.
// Only the AMS shell can send or consume these private, per-link frames.
export const meshFrame = "ams.mesh/1 ";

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("");
async function tag(scope: string, value: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([scope, value]));
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)).slice(0,12));
}
const valid = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{24}$/.test(s);

// One conversation per actual data channel, including in larger games.
// No waiting-room broadcasts, reusable player identifiers or mesh names.
// Neither side can supply a mesh card, network name or venue to install.
export class GameMesh {
  private readonly channel: RTCDataChannel;
  private readonly nonce = hex(crypto.getRandomValues(new Uint8Array(12)));
  private scope = $state("");
  private local = $state.raw<string[]>();
  private remote = $state.raw<Set<string>>();
  private incoming: string[] = [];
  private last = "";
  private generation = 0;
  private closed = false;
  proposal = $state("");
  private join?: (name: string) => Promise<void>;
  private declined = $state(false);
  private completed = $state(false);
  private peerJoined = $state(false);
  peerFailed = $state(false);
  waiting = $derived(this.completed && !this.peerJoined);
  interested = $state(false);
  invited = $state(false);
  busy = $state(false);
  error = $state("");
  shared = $derived(!!this.local?.some(t => this.remote?.has(t)));
  offer = $derived(!!this.proposal && !!this.local && !!this.remote && !this.shared &&
    !this.declined && !this.completed);
  joined = $derived(this.completed && this.peerJoined);

  constructor(channel: RTCDataChannel) {
    this.channel = channel;
    this.send({hello:this.nonce});
  }

  private send(message: object) {
    try {
      if (!this.closed && this.channel.readyState === "open")
        this.channel.send(meshFrame + JSON.stringify(message));
    } catch { /* Optional control traffic must never interrupt a game. */ }
  }

  receive(raw: string) {
    if (this.closed || this.declined || raw.length > 4096) return;
    const msg = JSON.parse(raw.slice(meshFrame.length));
    if (valid(msg?.hello) && !this.scope && msg.hello !== this.nonce) {
      this.scope = [this.nonce, msg.hello].sort().join(".");
      return;
    }
    if (!this.scope) return;
    if (Array.isArray(msg?.tags) && msg.tags.length <= 128 && msg.tags.every(valid)) {
      if (this.incoming.length + msg.tags.length > 4096) return;
      this.incoming.push(...msg.tags);
      if (!msg.more) {
        this.remote = new Set(this.incoming);
        this.incoming = [];
      }
    } else if (msg?.choice === "skip" && !this.busy && !this.completed) {
      this.declined = true;
      this.join = undefined;
    } else if (msg?.choice === "yes" && !this.invited) {
      this.invited = true;
      void this.commit();
    } else if (msg?.choice === "joined" && this.invited) {
      this.peerJoined = true;
      this.peerFailed = false;
    } else if (msg?.choice === "failed" && this.invited) {
      this.peerFailed = true;
    }
  }

  // Called reactively when the handshake or the local Devices graph changes.
  // Bind each comparison to BOTH device keys and both fresh nonces. A
  // matching tag is a display hint only, never an authenticated identity.
  compare(pairs: string[]) {
    const scope = this.scope;
    if (!scope || this.closed || this.declined || this.completed) return;
    const snapshot = JSON.stringify(pairs);
    if (snapshot === this.last) return;
    this.last = snapshot;
    const generation = ++this.generation;
    void Promise.all([tag(scope,"play"), ...pairs.slice(0,4096).map(key => tag(scope,key))])
      .then(([id,...tags]) => {
        if (this.closed || generation !== this.generation) return;
        this.proposal = gameNetworkPhrase(id);
        this.local = tags;
        // Ordered, bounded chunks fit under the room's 4 KiB frame limit.
        // An empty set also completes the handshake.
        for (let i=0; i < Math.max(1,tags.length); i+=128) {
          this.send({tags:tags.slice(i,i+128), more:i+128 < tags.length});
        }
      }).catch(() => { /* Comparison must never interrupt play. */ });
  }

  agree(join: (name: string) => Promise<void>) {
    if (!this.offer || this.busy || this.closed) return;
    this.join = join;
    if (!this.interested) {
      this.interested = true;
      this.send({choice:"yes"});
    }
    void this.commit();
  }

  private async commit() {
    if (!this.offer || !this.interested || !this.invited || !this.join ||
        this.closed || this.channel.readyState !== "open" || this.busy) return;
    this.busy = true;
    this.error = "";
    try {
      await this.join(this.proposal);
      this.completed = true;
      this.send({choice:"joined"});
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Couldn’t join the mesh.";
      this.send({choice:"failed"});
    } finally {
      this.busy = false;
    }
  }

  skip() {
    if (!this.offer || this.busy || this.closed) return;
    this.declined = true;
    this.join = undefined;
    this.send({choice:"skip"});
  }

  close() {
    this.closed = true;
    this.join = undefined;
    this.generation++;
  }
}
