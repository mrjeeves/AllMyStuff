import { captureCall, channelFrames } from "./browser/browser-call-capture";

// Use the call capture worklet and short, lossy packets over the room's
// already authenticated RTC connection. No extra SDP, ICE, or audio track
// crosses the game boundary. One 20 ms mono packet at 24 kHz.
const samples = 480;
export const voiceBytes = samples * 2;

export class GameVoice {
  private output?: AudioContext;
  private capture?: AbortController;
  private sinks = new Map<string, { gain: GainNode; next: number }>();
  live = false;
  get joined() { return !!this.output; }
  get opening() { return !!this.capture && !this.live; }

  async join() {
    const context = this.output ??= new AudioContext({latencyHint:"interactive"});
    try { await context.resume(); }
    catch (error) { if (context === this.output) this.leave(); throw error; }
  }

  async unmute(send:(pcm:Int16Array)=>void, stopped:()=>void) {
    if (!this.joined || this.capture) return;
    const controller = this.capture = new AbortController();
    const {signal} = controller;
    const ended = () => {
      if (signal.aborted) return;
      this.mute();
      stopped();
    };
    try {
      const track = await captureCall("mic",signal,ended);
      if (!track || signal.aborted) return;
      await channelFrames(track,"mic",signal,ended,()=>this.live,packet=>{
        if ("samples" in packet && packet.samples.length === samples) send(packet.samples);
      });
      if (!signal.aborted) this.live = true;
    } catch (error) {
      if (signal.aborted) return;
      this.mute();
      throw error;
    }
  }

  mute() {
    this.capture?.abort();
    this.capture = undefined;
    this.live = false;
  }

  play(id:string, pcm:Int16Array, volume:number) {
    const context = this.output;
    if (!context || context.state !== "running" || pcm.length !== samples || !volume) return false;
    let sink = this.sinks.get(id);
    if (!sink) {
      const gain = context.createGain();
      gain.connect(context.destination);
      this.sinks.set(id,sink={gain,next:0});
    }
    const now = context.currentTime;
    if (sink.next > now + .12) return false;
    sink.gain.gain.setTargetAtTime(volume,now,.01);
    const buffer = context.createBuffer(1,samples,24000);
    const data = buffer.getChannelData(0);
    for (let i=0;i<samples;i++) data[i]=pcm[i]/32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(sink.gain);
    if (sink.next < now) sink.next = now+.04;
    source.start(sink.next);
    sink.next += buffer.duration;
    return true;
  }

  silence(id:string) {
    this.sinks.get(id)?.gain.disconnect();
    this.sinks.delete(id);
  }

  leave() {
    this.mute();
    for (const id of this.sinks.keys()) this.silence(id);
    void this.output?.close().catch(()=>{});
    this.output = undefined;
  }
}
