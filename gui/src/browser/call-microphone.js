// Pack mono microphone samples off the UI thread into 20 ms AMS PCM buffers.
class CallMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.length = Math.round(sampleRate / 50);
    this.buffer = new Int16Array(this.length);
    this.used = 0;
  }

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.used++] = Math.round(Math.max(-1, Math.min(1, channel[i])) * 32767);
      if (this.used === this.length) {
        this.port.postMessage({ samples: this.buffer, time: currentTime }, [this.buffer.buffer]);
        this.buffer = new Int16Array(this.length);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("ams-call-microphone", CallMicrophone);
