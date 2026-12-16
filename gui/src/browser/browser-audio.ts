// One playout clock per authorized sink. Never buffer a backlog when
// the tab is suspended or autoplay is waiting for a user interaction.
export interface AudioPacket {
  rate(): number;
  channels(): number;
  seq(): number;
  samples(): Int16Array;
}

export function browserAudio() {
  const context = new AudioContext({ latencyHint: "interactive" });
  let stream: MediaStreamAudioSourceNode | undefined;
  let cursor = 0;
  let last = -1;
  function resume() {
    if (context.state === "suspended") void context.resume().catch(() => {});
  }
  window.addEventListener("pointerdown", resume);
  window.addEventListener("keydown", resume);
  return {
    listen(source?: MediaStream) {
      stream?.disconnect();
      stream = undefined;
      if (source) {
        stream = context.createMediaStreamSource(source);
        stream.connect(context.destination);
        resume();
      }
    },
    play(packet: AudioPacket) {
      const seq = packet.seq();
      const channels = packet.channels();
      const rate = packet.rate();
      const pcm = packet.samples(); // consumes the WASM allocation
      if (context.state !== "running" || seq <= last) return;
      last = seq;
      const now = context.currentTime;
      if (cursor > now + 0.25) return;
      const buffer = context.createBuffer(channels, pcm.length / channels, rate);
      for (let c = 0; c < channels; c++) {
        const output = buffer.getChannelData(c);
        for (let i = 0; i < output.length; i++) output[i] = pcm[i * channels + c] / 32768;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      if (cursor <= now) cursor = now + 0.04;
      source.start(cursor);
      cursor += buffer.duration;
    },
    close() {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      void context.close().catch(() => {});
    },
  };
}
