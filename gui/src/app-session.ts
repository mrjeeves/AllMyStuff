// The desktop CLI is attached to the main shell. A running page can live
// in a separate AMS window. The sandbox never gets access to this channel.
export type PinKind = "fleet" | "owner" | "manager";
export function eligiblePins(requirement: unknown, fleet: boolean, roles: PinKind[]) {
  const available: PinKind[] = fleet ? ["fleet", ...roles] : roles;
  return available.filter(kind => requirement === "any" || requirement === kind);
}

type LiveRequest = { action?: string; session?: string; data?: string };
type State = "off" | "pending" | "active";
const channelName = (scope: string) => "ams.live.v1/" + scope;
const name = /^[a-z][a-z0-9_-]{0,39}$/;

// A saved decision applies to local CLI callers. Session tokens stay in memory.
export type AgentAccess = {mode:"unset"|"ask"|"deny"} | {mode:"allow"; actions:string[]};
export const agentChanged = "ams-agent-permission";
export function agentAccess(key: string): AgentAccess {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "ask" || saved === "deny") return {mode:saved};
    if (saved) {
      const actions = JSON.parse(saved);
      if (Array.isArray(actions) && actions.length && actions.length <= 32 &&
          actions.every(a => typeof a === "string" && name.test(a))) return {mode:"allow", actions};
    }
  } catch { /* Never infer permission from missing or unreadable data. */ }
  return {mode:"unset"};
}
export function saveAgentAccess(key: string, access: AgentAccess) {
  if (access.mode === "unset") localStorage.removeItem(key);
  else localStorage.setItem(key, access.mode === "allow" ? JSON.stringify(access.actions) : access.mode);
  window.dispatchEvent(new CustomEvent(agentChanged, {detail:key}));
}

export async function liveCommand(scope: string, request: LiveRequest, current: () => boolean, timeout = 5000) {
  const { action = "status", session, data } = request;
  if (!name.test(action) || (data?.length ?? 0) > 16384) throw Error("Invalid live app action.");
  if (!session && !["status","connect"].includes(action)) throw Error("Use the session from apps live ID --action connect.");
  const input = data ? JSON.parse(data) : null;
  const id = crypto.randomUUID();
  const channel = new BroadcastChannel(channelName(scope));
  try {
    return await new Promise<unknown>((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error("No response. Check the running app before retrying.")), timeout);
      channel.onmessage = ({data})=>{
        if (data?.reply !== id) return;
        clearTimeout(timer);
        if (!current()) return reject(Error("The app or fleet changed."));
        if (data.error) reject(Error(data.error));
        else resolve(data.result);
      };
      channel.postMessage({ id, action, session, input });
    });
  } finally {
    channel.close();
  }
}

// Status can be read before consent. Project only bounded, declarative fields.
// App descriptions are untrusted data. Never dispatch handlers to discover tools.
function catalog(actions: string[], raw: unknown) {
  if (!raw || typeof raw !== "object") return {};
  const text = (s: unknown): s is string =>
    typeof s === "string" && s.length > 0 && s.length <= 200 && !/[\x00-\x1f\x7f]/.test(s);
  const tools = [];
  for (const action of actions) {
    if (!Object.hasOwn(raw,action)) continue;
    const spec = (raw as Record<string,any>)[action], schema = spec?.inputSchema;
    if (!text(spec?.description) || typeof spec.mutates !== "boolean" ||
        schema?.type !== "object" || !schema.properties || typeof schema.properties !== "object" ||
        !Array.isArray(schema.required) || schema.required.length > 16) continue;
    const properties: Record<string,unknown> = Object.create(null);
    const keys = Object.keys(schema.properties);
    if (keys.length > 16 || !keys.every(key => {
      const field = schema.properties[key];
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) ||
          !["string","boolean","number","integer"].includes(field?.type)) return false;
      const out: Record<string,unknown> = {type:field.type};
      if (text(field.description)) out.description = field.description;
      for (const limit of ["minLength","maxLength","minimum","maximum"]) {
        if (Number.isFinite(field[limit])) out[limit] = field[limit];
      }
      if (field.enum !== undefined) {
        if (!Array.isArray(field.enum) || !field.enum.length || field.enum.length > 32 ||
            !field.enum.every((v:unknown) => text(v) || Number.isFinite(v))) return false;
        out.enum = field.enum;
      }
      properties[key] = out;
      return true;
    }) || !schema.required.every((k:unknown)=>typeof k==="string" && Object.hasOwn(properties,k))) continue;
    tools.push({name:action, description:spec.description, mutates:spec.mutates,
      inputSchema:{type:"object", properties, required:schema.required, additionalProperties:false}});
    if (JSON.stringify(tools).length > 16384) return {};
  }
  return tools.length ? {tools} : {};
}

export function liveHost(scope: string, key: string, actions: string[], available: () => boolean,
  send: (call: {id:string; action:string; input:unknown}) => void,
  changed: (state: State) => void, metadata?: unknown) {
  const discovery = catalog(actions, metadata);
  const channel = new BroadcastChannel(channelName(scope));
  let state: State = "off", token = "", pending = "";
  let access = agentAccess(key);
  let consent: ReturnType<typeof setTimeout> | undefined;
  const fail = (reply:string, error:string) => channel.postMessage({reply,error});
  function stop() {
    clearTimeout(consent);
    if (pending) fail(pending, "Session stopped. Check the app before retrying.");
    token = pending = "";
    changed(state = "off");
  }
  function refresh() {
    const next = agentAccess(key);
    if (JSON.stringify(access) !== JSON.stringify(next)) {
      access = next;
      if (state !== "off") stop();
    }
  }
  // Settings may be in this window or a separate one. Also check at the
  // request and reply boundaries in case a storage event is still queued.
  const events = new AbortController();
  window.addEventListener("storage", refresh, {signal:events.signal});
  window.addEventListener(agentChanged, refresh, {signal:events.signal});
  function decide(allow: boolean) {
    refresh();
    if (state !== "pending" || !available()) return stop();
    if (access.mode !== "ask") {
      const prior = access;
      access = allow ? {mode:"allow",actions} : {mode:"deny"};
      try { saveAgentAccess(key, access); }
      catch (error) {
        access = prior;
        throw error;
      }
    }
    if (!allow) return stop();
    clearTimeout(consent);
    changed(state = "active");
  }
  channel.onmessage = ({data})=>{
    const {id,action,session,input} = data ?? {};
    if (!id || !action) return;
    refresh();
    const result = (value:unknown) => channel.postMessage({reply:id,result:value});
    if (!available()) return fail(id,"Open and unlock the app on this computer.");
    const approved = access.mode === "allow" ? access.actions : [];
    const allowed = actions.length > 0 && actions.every(a => approved.includes(a));
    const permission = access.mode === "allow" && !allowed ? "unset" : access.mode;
    if (action === "status") return result({state, actions, permission, ...discovery});
    if (action === "connect") {
      if (state !== "off") return fail(id,"An agent is already waiting or connected.");
      if (access.mode === "deny") return fail(id,"Agent access denied. Change it in App Settings on this computer.");
      token = crypto.randomUUID();
      changed(state = allowed ? "active" : "pending");
      if (!allowed) consent = setTimeout(stop, 60000);
      return result({state, session:token, actions});
    }
    if (!token || session !== token) return fail(id,"Session expired or unavailable.");
    if (action === "stop") { stop(); return result({state}); }
    if (state !== "active") return fail(id,"Waiting for approval in the app.");
    if (pending) return fail(id,"Wait for the last action to finish.");
    if (!actions.includes(action)) return fail(id,"Choose an action offered by this app.");
    pending = id;
    send({id,action,input});
    // An unanswered mutation might have succeeded. Never replay it.
    consent = setTimeout(stop, 4500);
  };
  return {
    decide,
    answer(id: string, json?: string) {
      refresh();
      if (!pending || pending !== id || state !== "active") return;
      clearTimeout(consent);
      pending = "";
      try {
        if (!available() || typeof json !== "string" || json.length > 16384) throw Error();
        channel.postMessage({reply:id, result:JSON.parse(json)});
      } catch { fail(id,"The app could not complete that action. Check its current state."); }
    },
    stop,
    close() {
      events.abort();
      stop();
      channel.close();
    }
  };
}
