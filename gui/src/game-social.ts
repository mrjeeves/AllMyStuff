import { GameVoice, voiceBytes } from "./game-voice";
import { level, readScene, type Audience, type Scene } from "./game-scene";

export const chatChannel = "ams-game-chat-v1";
export const audioChannel = "ams-game-voice-v1";
export type SocialAction = "messages" | "chat" | "game-chat" | "voice" | "player" | "scene";
type Line = { from:string; text:string; to?:string; game:boolean; seq:number };
type Link = {
  chat?: RTCDataChannel; audio?: RTCDataChannel;
  listening:boolean; live:boolean; ready:boolean;
  reset:number; count:number;
};
type Event = (line?:Line)=>void;
const open=(channel?:RTCDataChannel)=>channel?.readyState==="open";
function text(value:unknown) {
  if (typeof value!=="string" || !value.trim() || value.length>500)
    throw Error("Write a message of up to 500 characters.");
  return value.trim();
}

// One instance per live game. Control messages and audio never pass through
// ams.send. Trust only the peer bound to this connection for sender identity.
export class GameSocial {
  private links=new Map<string,Link>();
  private peers:string[]=[];
  private online:string[]=[];
  private me="";
  private muted=new Set<string>();
  private blocked=new Set<string>();
  private speaking=new Map<string,ReturnType<typeof setTimeout>>();
  private lines:Line[]=[];
  private seq=0;
  private scene?:Scene;
  private expires=0;
  private expiry?:ReturnType<typeof setTimeout>;
  private voice=new GameVoice();
  private audience:Audience="room";
  private talkTimer?:ReturnType<typeof setTimeout>;
  private talkUntil=0;
  private listeners=new Set<Event>();
  private closed=false;
  private sent=0;
  private reset=0;

  observe(listener:Event) {
    this.listeners.add(listener);
    return ()=>{this.listeners.delete(listener);};
  }
  private changed(line?:Line) {
    for (const fn of this.listeners) fn(line);
  }
  private currentScene() {
    return performance.now()<this.expires ? this.scene : undefined;
  }
  private gain(id:string) {
    return !this.blocked.has(id) && this.online.includes(id) ?
      level(this.currentScene(),this.audience,id) : 0;
  }
  snapshot() {
    const scene=this.currentScene();
    return {
      me:this.me, joined:this.voice.joined, live:this.voice.live, opening:this.voice.opening,
      speaking:this.speaking.has(this.me), audience:this.audience,
      team:!!scene?.team, nearby:!!scene?.radius,
      players:this.peers.map(id=>{
        const link=this.links.get(id);
        const ready=!!link?.ready && this.online.includes(id);
        const voice=ready && !this.blocked.has(id) && !!link?.listening && open(link.audio);
        return {id,ready,voice,live:voice && !!link?.live,
          muted:this.muted.has(id), blocked:this.blocked.has(id), speaking:this.speaking.has(id),
          audible:voice && !!this.gain(id)};
      })
    };
  }
  // Give games only room-scoped IDs. Keep Chat friend names, moderation
  // decisions, AMS messages and audio samples on the trusted side.
  publicState() {
    const state=this.snapshot();
    return {me:state.me,joined:state.joined,speaking:state.speaking,
      players:state.players.map(({id,ready,voice,speaking})=>({id,ready,voice,speaking}))};
  }
  messages() { return this.lines.slice(); }

  sync(me:string, peers:string[], online:string[]) {
    if (this.closed) return;
    const added=peers.some(id=>!this.peers.includes(id));
    this.me=me;
    this.peers=peers;
    this.online=online;
    for (const id of this.links.keys()) if (!online.includes(id)) this.silence(id);
    if ((!online.length || added) && (this.voice.live || this.voice.opening)) this.mute();
    this.changed();
  }

  attach(id:string, channel:RTCDataChannel) {
    const link:Link=this.links.get(id) ?? {listening:false,live:false,ready:false,reset:0,count:0};
    const audio=channel.label===audioChannel;
    const key=audio?"audio":"chat";
    if (this.closed || (!audio && channel.label!==chatChannel) || link[key]) return channel.close();
    this.links.set(id,link);
    link[key]=channel;
    channel.binaryType="arraybuffer";
    const current=()=>this.links.get(id)===link && link[key]===channel;
    channel.onclose=()=>{
      if (!current()) return;
      delete link[key];
      if (!audio) link.ready=link.listening=link.live=false;
      this.silence(id);
      this.changed();
    };
    const ready=()=>{
      if (!current()) return;
      if (audio) { this.changed(); return; }
      if (link.ready) return;
      link.ready=true;
      this.announce();
      this.changed();
    };
    channel.onopen=ready;
    if (open(channel)) ready();
    channel.onmessage=({data})=>{
      if (!current() || this.closed) return;
      if (audio) {
        if (data instanceof ArrayBuffer && data.byteLength===voiceBytes+2 && this.voice.joined &&
            link.live && !this.muted.has(id)) {
          const gain=Math.min(new Uint16Array(data,0,1)[0]/65535,this.gain(id));
          const samples=new Int16Array(data,2);
          if (gain && this.voice.play(id,samples,gain)) this.activity(id,samples);
        }
        return;
      }
      if (typeof data!=="string" || data.length>3200) return;
      const now=performance.now();
      if (now>=link.reset) { link.count=0; link.reset=now+1000; }
      if (++link.count>24) return;
      try {
        const msg=JSON.parse(data);
        // A peer may announce before our game channel's open event. Keep
        // its latest voice state while blocked, but never forward packets.
        if (msg.type==="voice" && typeof msg.joined==="boolean" && typeof msg.live==="boolean") {
          if (link.listening===msg.joined && link.live===(msg.joined && msg.live)) return;
          link.listening=msg.joined;
          link.live=msg.joined && msg.live;
          if (!link.live) this.silence(id);
          this.changed();
        } else if (msg.type==="chat" && !this.blocked.has(id) && this.online.includes(id) && typeof msg.game==="boolean" &&
            (msg.to===undefined || msg.to===this.me || msg.to==="team")) {
          this.append(id,text(msg.text),msg.to,msg.game);
        }
      } catch { /* A malformed peer frame never reaches the app. */ }
    };
  }
  detach(id:string) {
    const link=this.links.get(id);
    this.links.delete(id);
    link?.chat?.close();
    link?.audio?.close();
    this.silence(id);
  }
  private append(from:string, body:string, to:string|undefined, game:boolean) {
    const line={from,text:body,to,game,seq:++this.seq};
    this.lines=[...this.lines.slice(-99),line];
    this.changed(line);
  }
  private recipients(to?:string) {
    if (to!==undefined && to!=="team" && !this.peers.includes(to)) throw Error("Choose a current player.");
    const ids=this.online.filter(id=>!this.blocked.has(id) &&
      (to===undefined || to===id || (to==="team" && level(this.currentScene(),"team",id))));
    if (!ids.length) throw Error("No connected recipient.");
    for (const id of ids) {
      const channel=this.links.get(id)?.chat;
      if (!channel || !open(channel) || channel.bufferedAmount>16384)
        throw Error("Chat unavailable. Check that the players have updated AMS.");
    }
    return ids;
  }
  send(value:unknown,to?:string,game=false,preview=false) {
    const body=text(value);
    const ids=this.recipients(to);
    if (preview) return ids;
    const now=performance.now();
    if (now>=this.reset) {this.sent=0; this.reset=now+1000;}
    if (++this.sent>8) throw Error("Wait a moment before sending more messages.");
    const wire=JSON.stringify({type:"chat",text:body,to,game});
    for (const id of ids) this.links.get(id)!.chat!.send(wire);
    this.append(this.me,body,to,game);
    return ids;
  }
  setScene(value:unknown, preview=false) {
    const scene=readScene(value,this.peers);
    if (preview) return;
    const now=performance.now();
    if (!scene && !this.scene) return;
    const before=this.routing();
    this.scene=scene;
    this.expires=now+5000;
    clearTimeout(this.expiry);
    if (scene) this.expiry=setTimeout(()=>this.setScene(null),5000);
    for (const id of this.peers) if (!this.gain(id)) this.silence(id);
    if (before!==this.routing() || !scene) this.changed();
  }
  private routing() {
    const scene=this.currentScene();
    return [!!scene?.team,!!scene?.radius,...this.online.map(id=>!!this.gain(id))].join();
  }
  player(id:string, mode:string, preview=false) {
    if (!this.peers.includes(id) || !["mute","unmute","block","unblock"].includes(mode))
      throw Error("Choose a room player and mute, unmute, block or unblock.");
    if (preview) return;
    if (mode==="mute") this.muted.add(id);
    if (mode==="unmute") this.muted.delete(id);
    if (mode==="block") {
      this.blocked.add(id);
      this.lines=this.lines.filter(line=>line.from!==id);
    }
    if (mode==="unblock") this.blocked.delete(id);
    this.silence(id);
    this.announce();
    this.changed();
  }
  private announce() {
    for (const [id,link] of this.links) {
      const joined=this.voice.joined && !this.blocked.has(id);
      try {
        if (open(link.chat)) link.chat!.send(JSON.stringify({type:"voice",joined,live:joined && this.voice.live}));
      } catch { /* A closing link cannot prevent local microphone shutdown. */ }
    }
  }
  private activity(id:string, pcm:Int16Array) {
    if (!pcm.some(value=>Math.abs(value)>1000)) return;
    const was=this.speaking.get(id);
    clearTimeout(was);
    this.speaking.set(id,setTimeout(()=>{this.speaking.delete(id);this.changed();},350));
    if (!was) this.changed();
  }
  private silence(id:string) {
    clearTimeout(this.speaking.get(id));
    this.speaking.delete(id);
    this.voice.silence(id);
  }
  private transmit=(pcm:Int16Array)=>{
    if (!this.voice.live || this.closed) return;
    if (this.talkUntil && performance.now()>=this.talkUntil) return this.mute();
    this.activity(this.me,pcm);
    for (const [id,{audio,listening}] of this.links) {
      const gain=this.gain(id);
      if (!listening || !gain || !audio || !open(audio) || audio.bufferedAmount>voiceBytes*4) continue;
      const packet=new Int16Array(pcm.length+1);
      packet[0]=Math.round(gain*65535);
      packet.set(pcm,1);
      try { audio.send(packet.buffer); }
      catch { /* Drop late audio during a link repair. */ }
    }
  };
  private cancelTalk() {
    clearTimeout(this.talkTimer);
    this.talkUntil=0;
  }
  mute() {
    this.cancelTalk();
    this.voice.mute();
    this.silence(this.me);
    this.announce();
    this.changed();
  }
  async voiceAction(mode:string, preview=false, seconds?:unknown) {
    if (mode==="talk") {
      if (typeof seconds!=="number" || !Number.isInteger(seconds) || seconds<1 || seconds>30)
        throw Error("Choose between 1 and 30 seconds.");
      if (this.voice.live || this.voice.opening) throw Error("Mute before starting timed talk.");
      await this.voiceAction("unmute",true);
      if (preview || this.closed) return;
      // Include time waiting for permission. A late picker must never
      // activate the microphone after the authorized window expires.
      this.talkUntil=performance.now()+seconds*1000;
      this.talkTimer=setTimeout(()=>this.mute(),seconds*1000);
      try { await this.voiceAction("unmute"); }
      catch (error) { this.cancelTalk(); throw error; }
      return;
    }
    if (this.closed || !["join","leave","mute","unmute","room","team","nearby"].includes(mode))
      throw Error("Choose join, leave, mute, unmute, room, team or nearby.");
    if (mode==="unmute" && (!this.voice.joined || !this.online.length))
      throw Error("Join voice with another player first.");
    if ((mode==="team" && !this.currentScene()?.team) || (mode==="nearby" && !this.currentScene()?.radius))
      throw Error("Waiting for the game to provide teams or positions.");
    if (preview) return;
    if (mode==="mute") return this.mute();
    try {
      if (mode==="join") await this.voice.join();
      else if (mode==="unmute") {
        const wait=this.voice.unmute(this.transmit,()=>this.mute());
        this.changed();
        await wait;
      } else if (mode==="leave") {
        this.cancelTalk();
        this.voice.leave();
        for (const id of this.speaking.keys()) this.silence(id);
      } else {
        this.mute();
        this.audience=mode as Audience;
        for (const id of this.peers) this.silence(id);
      }
    } finally {
      if (!this.closed) { this.announce(); this.changed(); }
    }
  }
  close() {
    this.closed=true;
    this.cancelTalk();
    clearTimeout(this.expiry);
    this.voice.leave();
    for (const id of this.links.keys()) this.detach(id);
    this.silence(this.me);
    this.listeners.clear();
    this.lines=[];
  }
}
