// A signed introduction doubles as a request for pending deliveries. A
// browser can sleep longer than the outbox retry window without changing
// its boot ID. Only retry an unanswered introduction, never poll an idle link.
export class ChatReadiness {
  private jobs = new Map<string, {timer?:ReturnType<typeof setTimeout>}>();
  private recent = new Map<string,number>();

  request(peer:string, send:()=>boolean) {
    const now=Date.now();
    const last=this.recent.get(peer);
    if(this.jobs.has(peer) || (last!=null && now>=last && now-last<2500))return;
    this.recent.set(peer,now);
    const job:{timer?:ReturnType<typeof setTimeout>}={};
    this.jobs.set(peer,job);
    const attempt=(index:number)=>{
      if(this.jobs.get(peer)!==job)return;
      if(!send() || index===3) {
        this.finish(peer);
        return;
      }
      if(this.jobs.get(peer)===job)job.timer=setTimeout(()=>attempt(index+1),[2000,5000,15000][index]);
    };
    attempt(0);
  }

  finish(peer:string) {
    clearTimeout(this.jobs.get(peer)?.timer);
    this.jobs.delete(peer);
  }

  reconcile(keep:(peer:string)=>boolean) {
    for(const peer of this.recent.keys())if(!keep(peer)){
      this.finish(peer);
      this.recent.delete(peer);
    }
  }
}

// A background push already displays a generic notification. Keep the
// decrypted lines in local history without announcing the same catch-up twice.
let lastPush:number|undefined;
export function recentChatPush(now=Date.now()) {
  return lastPush!=null && now>=lastPush && now-lastPush<15_000;
}

export function listenForChatResume(recover:()=>void) {
  const visible=()=>{if(!document.hidden)recover()};
  const push=(event:MessageEvent)=>{
    if(event.origin!==location.origin) return;
    if(event.data?.type==="ams-chat-wake")lastPush=Date.now();
    if(event.data?.type==="ams-chat-wake" || event.data?.type==="ams-chat")recover();
  };
  document.addEventListener("visibilitychange",visible);
  window.addEventListener("online",recover);
  window.addEventListener("pageshow",visible);
  navigator.serviceWorker?.addEventListener("message",push);
  return ()=>{
    document.removeEventListener("visibilitychange",visible);
    window.removeEventListener("online",recover);
    window.removeEventListener("pageshow",visible);
    navigator.serviceWorker?.removeEventListener("message",push);
  };
}
