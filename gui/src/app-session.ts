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

export async function liveCommand(scope: string, request: LiveRequest, current: () => boolean) {
  const { action = "status", session, data } = request;
  if (!name.test(action) || (data?.length ?? 0) > 16384) throw Error("Invalid live app action.");
  if (!session && !["status","connect"].includes(action)) throw Error("Use the session from apps live ID --action connect.");
  const input = data ? JSON.parse(data) : null;
  const id = crypto.randomUUID();
  const channel = new BroadcastChannel(channelName(scope));
  try {
    return await new Promise<unknown>((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error("No response. Check the running app before retrying.")), 5000);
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

export function liveHost(scope: string, actions: string[], available: () => boolean,
  send: (call: {id:string; action:string; input:unknown}) => void,
  changed: (state: State) => void) {
  const channel = new BroadcastChannel(channelName(scope));
  let state: State = "off", token = "", pending = "";
  let consent: ReturnType<typeof setTimeout> | undefined;
  const fail = (reply:string, error:string) => channel.postMessage({reply,error});
  function stop() {
    clearTimeout(consent);
    if (pending) fail(pending, "Session stopped. Check the app before retrying.");
    token = pending = "";
    changed(state = "off");
  }
  channel.onmessage = ({data})=>{
    const {id,action,session,input} = data ?? {};
    if (!id || !action) return;
    const result = (value:unknown) => channel.postMessage({reply:id,result:value});
    if (!available()) return fail(id,"Open and unlock the app on this computer.");
    if (action === "status") return result({state, actions});
    if (action === "connect") {
      if (state !== "off") return fail(id,"An agent is already waiting or connected.");
      token = crypto.randomUUID();
      changed(state = "pending");
      consent = setTimeout(stop, 60000);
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
    approve() {
      if (state !== "pending" || !available()) return stop();
      clearTimeout(consent);
      changed(state = "active");
    },
    answer(id: string, json?: string) {
      if (!pending || pending !== id || state !== "active") return;
      clearTimeout(consent);
      pending = "";
      try {
        if (!available() || typeof json !== "string" || json.length > 16384) throw Error();
        channel.postMessage({reply:id, result:JSON.parse(json)});
      } catch { fail(id,"The app could not complete that action. Check its current state."); }
    },
    stop,
    close() { stop(); channel.close(); }
  };
}
