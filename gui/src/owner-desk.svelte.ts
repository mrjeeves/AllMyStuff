import { untrack } from "svelte";
import { app, canonicalNodeId as id } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import type { AppLibrary } from "./app-library.svelte";
import { activity } from "./security-activity.svelte";
import { notify } from "./notifications";
import { readProtected, protect, openPasskey, makePasskey } from "./owner-vault";
import { meshPolicy, signPolicy, signMeshAction, validateMeshAction, type MeshRequest } from "./mesh-approval";
import { isTauri, ownerPolicy, answerOwner, onBundle, onOwnerRequest, sendBundle } from "./tauri";
import {
  CodeWindow,
  preparePin,
  openPin,
  wrapId,
  type OwnerWrap,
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

type Request = {
  body: string;
  c: Challenge;
  peer: string;
  local: boolean;
  manager?: boolean;
  enroll?: string;
};
type Packet = {
  kind:
    | "owner/request"
    | "owner/reply"
    | "owner/enroll"
    | "owner/manager-enroll"
    | "owner/decline"
    | "owner/invalid"
    | "owner/pending"
    | "owner/get-pin"
    | "owner/activity"
    | "owner/activity-ack"
    | "owner/pin";
  body: string;
  proof?: Proof;
  digits?: string;
};
const localKey = (scope: string, device: string) => "ams.owner.v1." + JSON.stringify([scope, device]);
async function vault(scope: string, device: string, key?: string) {
  const value = await readProtected<Vault>(localKey(scope,device));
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
    ? (r.manager ? "Register Manager PIN for " : "Enroll owner device ") + label(r.peer)
    : {
        dissolve: "Dissolve the fleet from " + label(r.peer),
        admit: "Add " + label(r.c.target) + " as a member",
        owner: "Make " + label(r.c.target) + " an owner",
        limited: "Limit " + label(r.c.target) + " to explicit grants",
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
  // Only repeat requests this client actually sent to owners. A Security
  // popout opened later must also receive them from the authenticated sender.
  private offered = new Map<string, { packet: Packet; expires: number; revision: string }>();
  private completed?: BroadcastChannel;
  private seen = new Map<string, number>();
  private active = $state.raw<{ scope: string; device: string; revision: string }>();
  private ready = (p?: Rules | null, manager = false) => {
    const lib = this.library;
    if (
      !lib?.ready ||
      lib.error ||
      !lib.securityScope ||
      lib.securityScope !== app.fleetNetworkId ||
      (manager ? app.fleetRoleOf(me()) !== "manager" : !isOwner()) ||
      deviceLock.locked ||
      lib.policy !== deviceLock.policy ||
      this.rules === null ||
      this.rules?.revision !== p?.revision
    )
      throw Error(blocked);
    return lib;
  };
  private session = $state.raw<{ key: CryptoKey; device: string; revision: string; expires: number; passkey:boolean }>();
  unlocked = $derived(
    !!this.session &&
      this.session.device === me() &&
      this.session.revision === this.rules?.revision &&
      !deviceLock.locked &&
      isOwner(),
  );
  private wrapName(p: Pick<Rules, "scope" | "pin">) {
    return localKey(p.scope, me()) + ".pin." + p.pin;
  }
  private async current(p: Rules): Promise<OwnerWrap> {
    const data = await readProtected<OwnerWrap>(this.wrapName(p));
    if (!data) throw Error("Waiting for another owner to sync the Owner PIN. Keep both devices online.");
    const wrap = data;
    if ((await wrapId(wrap)) !== p.pin) throw Error(blocked);
    return wrap;
  }
  private async master(p: Rules, pin: string, file = false, rotate = false) {
    const device = me();
    this.ready(p);
    const wrap = await this.current(p);
    const key = await this.checked(localKey(p.scope, device), file, () =>
      openPin(p.scope, wrap, pin, file, rotate),
    );
    this.ready(p);
    if (me() !== device) throw Error(blocked);
    return key;
  }
  private async checked(id: string, file: boolean, open: () => Promise<CryptoKey>) {
    const name = id + ".attempts";
    const check = async () => {
      const s = JSON.parse(localStorage.getItem(name) ?? "null") ?? { tries: 0, until: 0 };
      if (!file && s.until > Date.now()) throw Error("Too many attempts. Try again in five minutes.");
      localStorage.setItem(name, JSON.stringify(s));
      let key: CryptoKey;
      try {
        key = await open();
      } catch (e) {
        if(id.startsWith(localKey(app.fleetNetworkId??"",me())))activity.record(file?"recoveryFailed":id.endsWith(".manager")?"managerFailed":"ownerFailed");
        if (++s.tries >= 5) {
          s.tries = 0;
          s.until = Date.now() + 300000;
        }
        localStorage.setItem(name, JSON.stringify(s));
        throw e;
      }
      localStorage.removeItem(name);
      return key;
    };
    return navigator.locks ? navigator.locks.request(name, check) : check();
  }
  private async signer(p: Rules, master: CryptoKey) {
    const device = me();
    if (!eligible(p, device)) throw Error(blocked);
    const v = await vault(p.scope, device, p.keys[device].key);
    if (!v) throw Error("This owner key is missing. Revoke it from another enrolled owner first.");
    const key = await unlockOwner(p.scope, device, v, master);
    this.ready(p);
    if (device !== me()) throw Error(blocked);
    return key;
  }
  private async key(pin: string) {
    const p = this.rules;
    if (!p || !eligible(p, me())) throw Error(blocked);
    this.ready(p);
    if (!pin && this.unlocked && this.session && this.session.expires > Date.now()) return this.session.key;
    return this.signer(p, await this.master(p, pin));
  }
  async unlock(pin: string) {
    const p = this.rules;
    if (!p || !pin) throw Error("Enter the Owner PIN.");
    const key = await this.key(pin);
    this.beginSession(p,key,false);
  }
  get passkeySession(){return !!this.session?.passkey && this.unlocked}
  private passkeyName(p:Rules){return this.wrapName(p)+".passkey."+p.keys[me()].key}
  hasPasskey(){
    const p=this.rules;
    return !!p && eligible(p,me()) && !!localStorage.getItem(this.passkeyName(p));
  }
  async setPasskey(enable:boolean,pin:string) {
    const p=this.rules,device=me();
    if(!p||!pin||!eligible(p,device))throw Error(blocked);
    const master=await this.master(p,pin,false,true);
    await this.signer(p,master);
    const slot=this.passkeyName(p);
    const record=enable?await makePasskey(slot,p.pin,label(device),master):undefined;
    this.ready(p);
    if (me()!==device)throw Error(blocked);
    if(record)localStorage.setItem(slot,record);
    else localStorage.removeItem(slot);
    activity.record(enable?"passOn":"passOff",{},p.scope);
  }
  async unlockPasskey() {
    const p=this.rules,device=me();
    if(!p||!eligible(p,device))throw Error(blocked);
    this.ready(p);
    const master=await openPasskey(this.passkeyName(p),p.pin);
    if(me()!==device)throw Error(blocked);
    this.beginSession(p,await this.signer(p,master),true);
  }
  private beginSession(p:Rules,key:CryptoKey,passkey:boolean){
    this.ready(p);
    if(document.hidden)throw Error(blocked);
    this.session={key,device:me(),revision:p.revision,expires:Date.now()+120000,passkey};
    for (const m of app.ownedFleet?.members ?? []) {
      const peer = id(m.device);
      if (peer !== me() && (isOwner(peer) || app.fleetRoleOf(peer) === "manager"))
        void sendBundle(p.scope, peer, { kind: "owner/pending", body: p.revision }).catch(() => {});
    }
  }
  lock() {
    this.hide();
    this.session = undefined;
  }
  async prepare(pin: string, repeat: string, old: string, file = false) {
    const p = this.rules,
      lib = this.ready(p),
      scope = lib.securityScope,
      device = me();
    if (pin !== repeat) throw Error("Owner PINs must match.");
    if (p && !eligible(p, device)) throw Error(blocked);
    const master = p ? await this.master(p, old, file, true) : undefined;
    const prepared = await preparePin(scope, pin, master);
    const sign = p && master ? await this.signer(p, master) : undefined;
    this.ready(p);
    const until = Date.now() + 300000;
    return {
      file: prepared.file,
      id: prepared.id,
      apply: async (confirmation: string) => {
        if (confirmation !== prepared.file) throw Error("Choose the Owner PIN recovery file you just saved.");
        if (Date.now() > until) throw Error("Setup expired. Start again.");
        const key = await openPin(scope, prepared.wrap, confirmation, true);
        const v = p ? undefined : await createOwner(scope, device, key);
        const signer = sign ?? (await unlockOwner(scope, device, v!, key));
        const next: Rules = p
          ? { ...p, pin: prepared.id }
          : {
              scope,
              pin: prepared.id,
              version: 0,
              revision: "",
              previous: "",
              keys: { [device]: { key: v!.key, code: true } },
              managers: "approval",
              add: "allow",
              remove: "approval",
            };
        this.ready(p);
        if (device !== me() || scope !== lib.securityScope) throw Error(blocked);
        const slot=this.wrapName(next),id=localKey(scope,device);
        const stored=await protect(slot,prepared.wrap),keyData=v&&await protect(id,v);
        this.ready(p);
        if (me()!==device)throw Error(blocked);
        localStorage.setItem(slot,stored);
        if(keyData)localStorage.setItem(id,keyData);
        await this.save(next, signer);
        activity.record(!p?"ownerSet":file?"ownerReset":"ownerChanged",{},scope);
        this.lock();
        if (p) {localStorage.removeItem(this.wrapName(p));localStorage.removeItem(this.passkeyName(p));}
        return p
          ? "Owner PIN changed. Other owners will sync when connected."
          : "Owner PIN active. This device is your first authenticator.";
      },
    };
  }
  enrollmentPending() {
    const p = this.rules;
    if (!p) return false;
    try {
      const pending = JSON.parse(localStorage.getItem(localKey(p.scope, me()) + ".requested") ?? "null");
      return pending?.revision === p.revision && pending.expires > Date.now();
    } catch {
      return false;
    }
  }
  async enroll(pin: string, manager = false) {
    const p = this.rules,
      device = me();
    if (!p || p.keys[device] || p.manager_keys?.[device]) throw Error(blocked);
    this.ready(p, manager);
    const scope = p.scope;
    if (manager && (![p.add, p.remove, p.managers].includes("manager") || !/^\d{6,16}$/.test(pin)))
      throw Error("Use 6 to 16 digits for the Manager PIN.");
    const key = manager ? pin : await this.master(p, pin);
    const v = await createOwner(scope, manager ? "manager:" + device : device, key);
    this.ready(p, manager);
    if (device !== me()) throw Error(blocked);
    const pending = localKey(scope, device) + ".requested";
    if (this.enrollmentPending())
      throw Error("An enrollment request is already pending.");
    const slot=localKey(scope,device)+(manager?".manager":"");
    const stored=await protect(slot,v);
    this.ready(p,manager);
    if(me()!==device)throw Error(blocked);
    localStorage.setItem(slot,stored);
    const body = JSON.stringify({
      scope,
      requester: device,
      target: device,
      nonce: crypto.randomUUID(),
      expires: Date.now() + 120000,
      revision: p.revision,
      key: v.key,
    });
    const packet: Packet = { kind: manager ? "owner/manager-enroll" : "owner/enroll", body };
    this.offered.set(body, {
      packet,
      expires: JSON.parse(body).expires,
      revision: p.revision,
    });
    try {
      await this.sendOwners(p, packet);
    } catch (e) {
      this.offered.delete(body);
      throw e;
    }
    localStorage.setItem(pending, JSON.stringify({ expires: Date.now() + 120000, revision: p.revision }));
    activity.record(manager?"managerRequested":"ownerRequested",{},scope);
    return "Approve this device in Security on another owner device within two minutes.";
  }
  private async save(p: Rules, key: CryptoKey) {
    const next = { ...p, version: p.version + 1, previous: p.revision, revision: crypto.randomUUID() };
    const body = JSON.stringify(next),
      device = me();
    const signed = { body, ...(await prove(key, device, "owners", body)) };
    const lib = this.ready(p.version ? p : undefined);
    if (me() !== device || lib.securityScope !== p.scope) throw Error(blocked);
    const signMesh=async(request:MeshRequest)=>{
      this.ready(p.version?p:undefined);
      if(me()!==device)throw Error(blocked);
      return signPolicy(next,device,key,request);
    };
    if(isTauri()){
      if(app.fleetMfaEnrolled) throw Error("Remove your previous external authenticator in Security before switching to the built-in one.");
      const request=await ownerPolicy<MeshRequest>({record:signed});
      const seal=await signMesh(request);
      await ownerPolicy({record:signed,at:request.at,seal});
    }else if(app.browserWorkspace){
      if(!app.browserFleet)throw Error(blocked);
      await app.browserFleet.setOwnerPolicy(meshPolicy(next),signMesh);
    }else if(!import.meta.env.DEV)throw Error(blocked);
    this.ready(p.version?p:undefined);
    await lib.saveOwners(signed);
  }
  async change(p: Rules, next: Rules, pin: string, confirmed = false) {
    this.ready(p);
    if (!pin)throw Error("Enter your Owner PIN for this change.");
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
    if (p.add!==next.add||p.managers!==next.managers||p.remove!==next.remove)activity.record("rules",{},p.scope);
    for(const [target,entry] of Object.entries(p.keys)){
      if(!next.keys[target])activity.record("revoked",{target},p.scope);
      else if(next.keys[target].code!==entry.code)activity.record(entry.code?"authenticatorOff":"authenticatorOn",{target},p.scope);
    }
    for(const target of Object.keys(p.manager_keys??{}))if(!next.manager_keys?.[target])activity.record("managerRemoved",{target},p.scope);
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
    this.offered.delete(r.body);
    if (broadcast) this.completed?.postMessage(r.c.nonce);
    this.queue = this.queue.filter((t) => t.c.nonce !== r.c.nonce);
    if (this.prompt?.c.nonce === r.c.nonce) this.prompt = undefined;
  }
  async dismiss(r: Request) {
    if (!r.local && (!this.unlocked || !this.session || this.session.expires <= Date.now()))
      throw Error("Unlock the authenticator first.");
    this.remove(r);
    if(!r.local)activity.record(r.enroll?"enrollDeclined":"declined",{requester:r.peer,target:r.c.target,action:r.c.action},r.c.scope);
    if (r.local) await answerOwner({ nonce: r.c.nonce }).catch(() => {});
    else await sendBundle(r.c.scope, r.peer, { kind: "owner/decline", body: r.body }).catch(() => {});
  }
  get appPins(): ("owner" | "manager")[] {
    const p = this.rules;
    if (!p || p.scope !== app.fleetNetworkId || deviceLock.locked) return [];
    if (isOwner()) return ["owner"];
    return app.fleetRoleOf(me()) === "manager" && p.manager_keys?.[me()] ? ["manager"] : [];
  }
  async checkAppPin(kind: "owner" | "manager", pin: string) {
    const p = this.rules, device = me();
    if (!p || !this.appPins.includes(kind) || !pin) throw Error(blocked);
    if (kind === "owner") await this.master(p, pin);
    else await this.managerKey(p, device, pin);
    this.ready(p, kind === "manager");
    if (device !== me()) throw Error(blocked);
  }
  private async managerKey(p: Rules, device: string, pin: string) {
    this.ready(p, true);
    const name = localKey(p.scope, device) + ".manager";
    const v = await readProtected<Vault>(name);
    if (!v || v.key !== p.manager_keys?.[device])
      throw Error("Ask an owner to revoke this registration, then register again.");
    return this.checked(name, false, async () => {
      try {
        return await unlockOwner(p.scope, "manager:" + device, v, pin);
      } catch {
        throw Error("Check the Manager PIN.");
      }
    });
  }
  async confirmManager(r: Request, pin: string) {
    const p = this.rules,
      device = me();
    if (!p || !r.local || r.peer !== device || r.c.mode !== "manager" || !p.manager_keys?.[device])
      throw Error(blocked);
    this.ready(p, true);
    parseChallenge(r.body, p.scope, p, device);
    const key = await this.managerKey(p, device, pin);
    const proof = {...await prove(key,device,"approval",r.body),...await signMeshAction(key,p,r.c)};
    this.ready(p, true);
    if (device !== me() || r.c.expires <= Date.now() || !this.queue.includes(r)) throw Error(blocked);
    await answerOwner({ ...proof, nonce: r.c.nonce });
    activity.record("confirmed",{target:r.c.target,action:r.c.action},r.c.scope);
    this.remove(r);
  }
  async approve(r: Request, pin: string) {
    const p = this.rules;
    if (!p || !eligible(p, me()) || r.c.mode === "code") throw Error(blocked);
    if (!pin && this.passkeySession && (r.enroll || r.c.mode==="owner"))throw Error("Enter your Owner PIN for this change.");
    const key = await this.key(pin);
    if (r.enroll) {
      if (
        p.keys[r.peer] ||
        p.manager_keys?.[r.peer] ||
        p.revision !== r.c.revision ||
        r.c.expires <= Date.now()
      )
        throw Error(blocked);
      if (r.manager) {
        if (app.fleetRoleOf(r.peer) !== "manager" || ![p.add, p.remove, p.managers].includes("manager"))
          throw Error(blocked);
        await this.save({ ...p, manager_keys: { ...p.manager_keys, [r.peer]: r.enroll } }, key);
      } else {
        if (!isOwner(r.peer)) throw Error(blocked);
        await this.save({ ...p, keys: { ...p.keys, [r.peer]: { key: r.enroll, code: false } } }, key);
      }
      activity.record(r.manager?"managerAdded":"enrolled",{target:r.peer},r.c.scope);
      this.remove(r);
    } else await this.sign(r, key);
  }
  private async sign(r: Request, key: CryptoKey) {
    const p = this.rules;
    if (!p || !eligible(p, me())) throw Error(blocked);
    this.ready(p);
    parseChallenge(r.body, p.scope, p, r.peer);
    const proof = {...await prove(key,me(),"approval",r.body),...await signMeshAction(key,p,r.c)};
    this.ready(p);
    if (r.local) await answerOwner({ ...proof, nonce: r.c.nonce });
    else await sendBundle(p.scope, r.peer, { kind: "owner/reply", body: r.body, proof });
    activity.record(r.c.mode==="code"?"code":"approved",{requester:r.peer,target:r.c.target,action:r.c.action},r.c.scope);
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
      if (!key) {activity.record("codeFailed",{},p.scope);throw Error("Open a fresh code here in Security.");}
      await this.sign(r, key);
    } else {
      await sendBundle(p.scope, device, { kind: "owner/request", body: r.body, digits });
      app.toast("info", "Checking the code on " + label(device) + ".");
    }
  }
  async sendRequest(r: Request) {
    const p = this.rules;
    if (!r.local || !p || r.c.mode === "code") throw Error(blocked);
    this.offered.set(r.body, {
      packet: { kind: "owner/request", body: r.body },
      expires: r.c.expires,
      revision: p.revision,
    });
    await this.sendOwners(p, { kind: "owner/request", body: r.body });
    this.prompt = undefined;
    app.toast("info", "Sent to owner devices. Check pending requests in Security.");
  }
  private async receive(scope: string, peer: string, packet: Packet, local = false) {
    if(!local && typeof packet.body==="string" && (packet.kind==="owner/activity"||packet.kind==="owner/activity-ack")){
      activity.receive(scope,peer,packet.kind,packet.body,this.main);
      return;
    }
    const p = this.rules;
    if (
      !p ||
      p.scope !== scope ||
      !packet ||
      typeof packet.body !== "string" ||
      packet.body.length > 18000 ||
      !app.canManageFleet
    )
      return;
    const { body, kind } = packet;
    if (kind === "owner/pending") {
      if (local || !eligible(p, peer) || body !== p.revision) return;
      for (const offer of this.offered.values())
        if (offer.expires > Date.now() && offer.revision === p.revision)
          await sendBundle(scope, peer, offer.packet);
      return;
    }
    if (kind === "owner/get-pin" || kind === "owner/pin") {
      if (!isOwner(peer) || !isOwner() || local) return;
      if (kind === "owner/get-pin") {
        if (!this.main || body !== p.pin) return;
        const wrap = await this.current(p);
        if (isOwner(peer) && isOwner() && this.rules?.pin === p.pin)
          await sendBundle(scope, peer, { kind: "owner/pin", body: JSON.stringify(wrap) });
      } else {
        const wrap: OwnerWrap = JSON.parse(body);
        if ((await wrapId(wrap)) === p.pin && this.rules?.pin === p.pin && isOwner() && isOwner(peer))
          localStorage.setItem(this.wrapName(p), await protect(this.wrapName(p),wrap));
      }
      return;
    }
    if (kind === "owner/reply" || kind === "owner/decline" || kind === "owner/invalid") {
      if (
        kind === "owner/decline" &&
        eligible(p, peer) &&
        ["owner/enroll", "owner/manager-enroll"].includes(this.offered.get(body)?.packet.kind ?? "")
      ) {
        this.offered.delete(body);
        localStorage.removeItem(localKey(scope, me()) + ".requested");
        app.toast("warn", "Owner declined enrollment.");
        return;
      }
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
    if (kind === "owner/enroll" || kind === "owner/manager-enroll") {
      const manager = kind === "owner/manager-enroll";
      const c = JSON.parse(body);
      if (
        local ||
        (manager
          ? app.fleetRoleOf(peer) !== "manager" || ![p.add, p.remove, p.managers].includes("manager")
          : !isOwner(peer)) ||
        p.manager_keys?.[peer] ||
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
      r = { c, peer, local, body, enroll: c.key, manager };
    } else if (kind === "owner/request") {
      const c = parseChallenge(body, scope, p, peer);
      if(c.mesh)validateMeshAction(p,c,c.mesh);
      if ((c.mode === "owner" || (!local && c.mode === "manager")) && !isOwner(peer)) return;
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
          activity.record("codeFailed",{requester:peer},scope);
          await sendBundle(scope, peer, { kind: "owner/invalid", body });
        }
        return;
      }
    } else return;
    if (this.seen.has(r.c.nonce) || this.queue.length >= 12) return;
    this.seen.set(r.c.nonce, r.c.expires);
    this.queue = [...this.queue, r];
    if(local && this.main)activity.record("requested",{target:r.c.target,action:r.c.action},scope);
    if (local) {
      if (r.c.mode === "manager" && !isOwner()) {
        if (this.main || document.hasFocus()) this.prompt = r;
        return;
      }
      if (r.c.mode !== "code" && !p.keys[me()] && !this.main) return;
      this.prompt = r;
      if (r.c.mode !== "code" && !p.keys[me()]) await this.sendRequest(r);
    } else {
      if (this.main && activity.enabled("requests")) {
        notify({ kind: "security", approval: true, id: "owner-" + r.c.nonce, sender: "Fleet", until: 0 });
      }
    }
  }
  private main = false;
  connect(library: AppLibrary, main: boolean) {
    this.library = library;
    this.main = main;
    const stopActivity=activity.connect(main);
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
    let retry = 0,
      prior = "";
    const timer = setInterval(() => {
      if (this.session && (!this.unlocked || this.session.expires <= Date.now())) this.lock();
      const p = this.rules;
      for (const [body, offer] of this.offered)
        if (offer.expires <= Date.now() || offer.revision !== p?.revision) this.offered.delete(body);
      if (main && p && isOwner()) {
        const name = this.wrapName(p);
        if (name !== prior) {
          const prefix=localKey(p.scope, me())+".pin.";
          for(const slot of Object.keys(localStorage)) {
            if(slot.startsWith(prefix) && slot!==name && (!p.keys[me()] || slot!==this.passkeyName(p)))
              localStorage.removeItem(slot);
          }
          prior = name;
          retry = 0;
        }
        if (Date.now() >= retry) {
          retry = Date.now() + 7000;
          if (!localStorage.getItem(name)) {
            const owners =
              app.ownedFleet?.members.filter((m) => isOwner(m.device) && id(m.device) !== me()) ?? [];
            for (const m of owners)
              void sendBundle(p.scope, id(m.device), { kind: "owner/get-pin", body: p.pin }).catch(() => {});
          }
        }
      }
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
      if (document.hidden) this.lock();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      stopActivity();
      this.offered.clear();
      this.completed?.close();
      this.completed = undefined;
      untrack(() => this.lock());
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
