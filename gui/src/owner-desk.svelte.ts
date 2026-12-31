import { untrack } from "svelte";
import { app, canonicalNodeId as id } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import type { AppLibrary } from "./app-library.svelte";
import { notify } from "./notifications";
import { answerOwner, onBundle, onOwnerRequest, sendBundle } from "./tauri";
import {
  CodeWindow,
  createOwner,
  unlockOwner,
  readRules,
  needsWarning,
  prove,
  parseChallenge,
  checkProof,
  type Rules,
  type Vault,
  type Challenge,
  type Proof,
} from "./owner-security";

type Request = { body: string; c: Challenge; peer: string; local: boolean; enroll?: string };
type Packet = {
  kind: "owner/request" | "owner/reply" | "owner/enroll" | "owner/decline" | "owner/invalid";
  body: string;
  proof?: Proof;
  digits?: string;
};
const localKey = (scope: string, device: string) => "ams.owner.v1." + JSON.stringify([scope, device]);
function vault(scope: string, device: string, key?: string): Vault | undefined {
  const value = JSON.parse(localStorage.getItem(localKey(scope, device)) ?? "null");
  return value && (!key || value.key === key) ? value : undefined;
}
const blocked = "Fleet security changed. Reopen Security and try again.";
export const me = () => id(app.localId);
export const isOwner = (device = me()) => app.fleetRoleOf(device) === "owner";
export const label = (device: string) =>
  app.ownedFleet?.members.find((m) => id(m.device) === device)?.label ||
  app.node(device)?.label ||
  device.slice(0, 12);
const eligible = (p: Rules, device: string) => isOwner(device) && Object.hasOwn(p.keys, device);
export const title = (r: Request) =>
  r.enroll
    ? "Set an Owner PIN on " + label(r.peer)
    : {
        dissolve: "Dissolve the fleet from " + label(r.peer),
        admit: "Add " + label(r.c.target) + " as a member",
        owner: "Make " + label(r.c.target) + " an owner",
        controller: "Make " + label(r.c.target) + " a manager",
        member: "Make " + label(r.c.target) + " a member",
        remove: "Remove " + label(r.c.target) + " from this fleet",
      }[r.c.action];
class OwnerDesk {
  library = $state.raw<AppLibrary>();
  rules = $derived.by(() => {
    const l = this.library;
    if (l?.ready && l.ownerEnvelope && l.securityScope === app.fleetNetworkId) {
      try {
        return readRules(l.ownerEnvelope, l.securityScope);
      } catch {
        return null;
      }
    }
    return undefined;
  });
  private window = new CodeWindow();
  view = $state({ digits: "", left: 0 });
  queue = $state.raw<Request[]>([]);
  prompt = $state.raw<Request>();
  private completed?: BroadcastChannel;
  private seen = new Map<string, number>();
  private active = $state.raw<{ scope: string; device: string; revision: string }>();
  private ready = (p?: Rules | null) => {
    const lib = this.library;
    if (
      !lib?.ready ||
      lib.error ||
      !lib.securityScope ||
      lib.securityScope !== app.fleetNetworkId ||
      !isOwner() ||
      deviceLock.locked ||
      lib.policy !== deviceLock.policy ||
      this.rules === null ||
      this.rules?.revision !== p?.revision
    )
      throw Error(blocked);
    return lib;
  };
  private async key(pin: string, rewrap = false) {
    const p = this.rules,
      device = me();
    if (!p || !eligible(p, device)) throw Error("Use an enrolled owner device.");
    this.ready(p);
    const v = vault(p.scope, device, p.keys[device].key);
    if (!v)
      throw Error("This owner key is missing. Have another owner remove it and set up this device again.");
    const name = localKey(p.scope, device) + ".attempts";
    const check = async () => {
      const s = JSON.parse(localStorage.getItem(name) ?? "null") ?? { tries: 0, until: 0 };
      if (s.until > Date.now()) throw Error("Too many attempts. Try again in five minutes.");
      localStorage.setItem(name, JSON.stringify(s));
      let key: CryptoKey;
      try {
        key = await unlockOwner(p.scope, device, v, pin, rewrap);
      } catch (e) {
        if (++s.tries >= 5) {
          s.tries = 0;
          s.until = Date.now() + 300000;
        }
        localStorage.setItem(name, JSON.stringify(s));
        throw e;
      }
      localStorage.removeItem(name);
      this.ready(p);
      if (me() !== device) throw Error(blocked);
      return key;
    };
    return navigator.locks ? navigator.locks.request(name, check) : check();
  }
  async setup(pin: string, repeat: string, old: string) {
    const p = this.rules,
      lib = this.ready(p),
      scope = lib.securityScope,
      device = me();
    if (pin !== repeat) throw Error("Owner PINs must match.");
    const exists = p?.keys[device];
    const oldKey = exists ? await this.key(old, true) : undefined;
    const local = localKey(scope, device);
    const start = localStorage.getItem(local);
    const v = await createOwner(scope, device, pin, oldKey, exists?.key);
    const key = await unlockOwner(scope, device, v, pin);
    this.ready(p);
    if (device !== me() || scope !== lib.securityScope || start !== localStorage.getItem(local))
      throw Error(blocked);
    if (!exists && p && Object.values(p.keys).some((k) => k.key === vault(scope, device)?.key))
      throw Error(blocked);
    localStorage.setItem(local, JSON.stringify(v));
    this.hide();
    if (exists) return "Owner PIN changed on this device.";
    if (!p) {
      await this.save(
        {
          scope,
          version: 0,
          revision: "",
          previous: "",
          keys: { [device]: { key: v.key, code: true } },
          managers: "approval",
          add: "allow",
          remove: "approval",
        },
        key,
      );
      return "This device is your first authenticator.";
    }
    const body = JSON.stringify({
      scope,
      requester: device,
      target: device,
      nonce: crypto.randomUUID(),
      expires: Date.now() + 120000,
      revision: p.revision,
      key: v.key,
    });
    await this.sendOwners(p, { kind: "owner/enroll", body });
    return "Approve this device in Security on another owner device within two minutes.";
  }
  private async save(p: Rules, key: CryptoKey) {
    const next = { ...p, version: p.version + 1, previous: p.revision, revision: crypto.randomUUID() };
    const body = JSON.stringify(next),
      device = me();
    const signed = { body, ...(await prove(key, device, "owners", body)) };
    const lib = this.ready(p.version ? p : undefined);
    if (me() !== device || lib.securityScope !== p.scope) throw Error(blocked);
    await lib.saveOwners(signed);
  }
  async change(p: Rules, next: Rules, pin: string, confirmed = false) {
    this.ready(p);
    if (!Object.keys(next.keys).some((d) => isOwner(d)))
      throw Error("Keep at least one owner key. Set up another owner first.");
    if (
      !Object.values(next.keys).some((k) => k.code) &&
      [next.add, next.remove, next.managers].includes("code")
    )
      throw Error("Change the code requirements before removing the last authenticator.");
    for (const [device, k] of Object.entries(next.keys)) {
      if (k.code && !p.keys[device]?.code && (!isOwner(device) || (!confirmed && needsWarning(p, device))))
        throw Error("Review this additional authenticator first.");
    }
    await this.save(next, await this.key(pin));
  }
  async show(pin: string) {
    const p = this.rules;
    if (!p?.keys[me()]?.code) throw Error(blocked);
    const key = await this.key(pin);
    if (document.hidden) throw Error("Return to Security and try again.");
    this.active = { scope: p.scope, device: me(), revision: p.revision };
    this.window.start(key);
    this.view = this.window.tick();
  }
  hide() {
    this.window.clear();
    this.view = this.window.tick();
    this.active = undefined;
  }
  private async sendOwners(p: Rules, packet: Packet) {
    const peers = Object.keys(p.keys).filter((k) => k !== me() && eligible(p, k));
    const sent = await Promise.allSettled(peers.map((peer) => sendBundle(p.scope, peer, packet)));
    if (!sent.some((r) => r.status === "fulfilled"))
      throw Error("Open AMS on an enrolled owner device and retry.");
  }
  private remove(r: Request, broadcast = true) {
    if (broadcast) this.completed?.postMessage(r.c.nonce);
    this.queue = this.queue.filter((t) => t.c.nonce !== r.c.nonce);
    if (this.prompt?.c.nonce === r.c.nonce) this.prompt = undefined;
  }
  async dismiss(r: Request) {
    this.remove(r);
    if (r.local) await answerOwner({ nonce: r.c.nonce }).catch(() => {});
    else await sendBundle(r.c.scope, r.peer, { kind: "owner/decline", body: r.body }).catch(() => {});
  }
  async approve(r: Request, pin: string) {
    const p = this.rules;
    if (!p || !eligible(p, me()) || r.c.mode === "code") throw Error(blocked);
    const key = await this.key(pin);
    if (r.enroll) {
      if (!isOwner(r.peer) || p.keys[r.peer] || p.revision !== r.c.revision || r.c.expires <= Date.now())
        throw Error(blocked);
      await this.save({ ...p, keys: { ...p.keys, [r.peer]: { key: r.enroll, code: false } } }, key);
      this.remove(r);
    } else await this.sign(r, key);
  }
  private async sign(r: Request, key: CryptoKey) {
    const p = this.rules;
    if (!p || !eligible(p, me())) throw Error(blocked);
    this.ready(p);
    parseChallenge(r.body, p.scope, p, r.peer);
    const proof = await prove(key, me(), "approval", r.body);
    this.ready(p);
    if (r.local) await answerOwner({ ...proof, nonce: r.c.nonce });
    else await sendBundle(p.scope, r.peer, { kind: "owner/reply", body: r.body, proof });
    this.remove(r);
  }
  async sendCode(r: Request, device: string, digits: string) {
    const p = this.rules;
    if (
      !r.local ||
      !p ||
      !p.keys[device]?.code ||
      !eligible(p, device) ||
      r.c.mode !== "code" ||
      !/^\d{6}$/.test(digits)
    )
      throw Error("Select an authenticator and enter six digits.");
    parseChallenge(r.body, p.scope, p, me());
    if (device === me()) {
      const key = this.window.use(digits);
      this.view = this.window.tick();
      if (!key) throw Error("Open a fresh code here in Security.");
      await this.sign(r, key);
    } else {
      await sendBundle(p.scope, device, { kind: "owner/request", body: r.body, digits });
      app.toast("info", "Checking the code on " + label(device) + ".");
    }
  }
  async sendRequest(r: Request) {
    const p = this.rules;
    if (!r.local || !p || r.c.mode === "code") throw Error(blocked);
    await this.sendOwners(p, { kind: "owner/request", body: r.body });
    this.prompt = undefined;
    app.toast("info", "Sent to owner devices. Check pending requests in Security.");
  }
  private async receive(scope: string, peer: string, packet: Packet, local = false) {
    const p = this.rules;
    if (
      !p ||
      p.scope !== scope ||
      !packet ||
      typeof packet.body !== "string" ||
      packet.body.length > 2048 ||
      !app.canManageFleet
    )
      return;
    const { body, kind } = packet;
    if (kind === "owner/reply" || kind === "owner/decline" || kind === "owner/invalid") {
      const r = this.queue.find((t) => t.local && t.body === body);
      if (!r || !eligible(p, peer)) return;
      if (kind === "owner/invalid") {
        if (r.c.mode === "code" && p.keys[peer].code)
          app.toast("warn", "Code expired or incorrect. Check the authenticator.");
        return;
      }
      if (kind === "owner/decline") {
        app.toast("warn", "Owner declined the request.");
        await this.dismiss(r);
        return;
      }
      if (
        packet.proof?.signer !== peer ||
        (r.c.mode === "code" && !p.keys[peer].code) ||
        !(await checkProof(p.keys[peer].key, "approval", body, packet.proof.signature))
      )
        return;
      await answerOwner({ ...packet.proof, nonce: r.c.nonce });
      this.remove(r);
      return;
    }
    if (!local && (!eligible(p, me()) || !["owner", "manager"].includes(app.fleetRoleOf(peer) ?? ""))) return;
    let r: Request;
    if (kind === "owner/enroll") {
      const c = JSON.parse(body);
      if (
        local ||
        !isOwner(peer) ||
        p.keys[peer] ||
        c.scope !== scope ||
        c.revision !== p.revision ||
        c.requester !== peer ||
        c.target !== peer ||
        typeof c.nonce !== "string" ||
        c.nonce.length !== 36 ||
        !Number.isSafeInteger(c.expires) ||
        c.expires <= Date.now() ||
        c.expires > Date.now() + 150000 ||
        typeof c.key !== "string" ||
        atob(c.key).length !== 65
      )
        return;
      r = { c, peer, local, body, enroll: c.key };
    } else if (kind === "owner/request") {
      const c = parseChallenge(body, scope, p, peer);
      if (c.mode === "owner" && !isOwner(peer)) return;
      r = { c, peer, local, body };
      if (!local && c.mode === "code") {
        if (
          !p.keys[me()].code ||
          deviceLock.locked ||
          !this.active ||
          this.active.device !== me() ||
          this.active.scope !== scope ||
          this.active.revision !== p.revision
        )
          return;
        const key = this.window.use(packet.digits ?? "");
        this.view = this.window.tick();
        if (key) await this.sign(r, key);
        else {
          if (!this.view.digits) this.hide();
          await sendBundle(scope, peer, { kind: "owner/invalid", body });
        }
        return;
      }
    } else return;
    if (this.seen.has(r.c.nonce) || this.queue.length >= 12) return;
    this.seen.set(r.c.nonce, r.c.expires);
    this.queue = [...this.queue, r];
    if (local) {
      if (r.c.mode !== "code" && !p.keys[me()] && !this.main) return;
      this.prompt = r;
      if (r.c.mode !== "code" && !p.keys[me()]) await this.sendRequest(r);
    } else {
      if (this.main || document.hasFocus()) this.prompt ??= r;
      if (this.main) {
        notify({ kind: "security", approval: true, id: "owner-" + r.c.nonce, sender: "Fleet", until: 0 });
      }
    }
  }
  private main = false;
  connect(library: AppLibrary, main: boolean) {
    this.library = library;
    this.main = main;
    if (typeof BroadcastChannel !== "undefined") {
      const channel = (this.completed = new BroadcastChannel("ams-owner-closed"));
      channel.onmessage = (e) => {
        const r = this.queue.find((t) => t.c.nonce === e.data);
        if (r) this.remove(r, false);
      };
    }
    const stop = onBundle<{ scope: string; peer: string; packet: Packet }>(({ scope, peer, packet }) => {
      if (typeof packet?.kind === "string" && packet.kind.startsWith("owner/"))
        void this.receive(scope, id(peer), packet).catch(() => {});
    });
    const local = onOwnerRequest((body) => {
      if (!main && !document.hasFocus()) return;
      void this.receive(library.securityScope, me(), { kind: "owner/request", body }, true).catch((e) =>
        app.toast("warn", String(e)),
      );
    });
    const timer = setInterval(() => {
      if (this.active) {
        const a = this.active;
        if (
          deviceLock.locked ||
          !isOwner() ||
          a.scope !== app.fleetNetworkId ||
          a.device !== me() ||
          a.revision !== this.rules?.revision
        )
          this.hide();
        else {
          this.view = this.window.tick();
          if (!this.view.digits) this.hide();
        }
      }
      for (const r of this.queue)
        if (
          r.c.expires <= Date.now() ||
          r.c.revision !== this.rules?.revision ||
          r.c.scope !== app.fleetNetworkId
        )
          this.remove(r, false);
      for (const [n, t] of this.seen) if (t <= Date.now()) this.seen.delete(n);
    }, 500);
    const hide = () => {
      if (document.hidden) this.hide();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      this.completed?.close();
      this.completed = undefined;
      untrack(() => this.hide());
      clearInterval(timer);
      document.removeEventListener("visibilitychange", hide);
      for (const s of [stop, local])
        void s.then(
          (off) => off(),
          () => {},
        );
    };
  }
}
export const desk = new OwnerDesk();
