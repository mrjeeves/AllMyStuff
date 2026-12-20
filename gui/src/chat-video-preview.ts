/*! Mediabunny 1.66.8, copyright Vanilagy and contributors, MPL-2.0.
 * Source: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz
 * License: https://mozilla.org/MPL/2.0/ */
// Loaded only on demand after direct playback fails. No URL, playlist or
// external media source is accepted, only the verified bytes of this file.
import {
  BlobSource, CustomSource, Conversion, Input, Output, StreamTarget,
  MATROSKA, MP4, MPEG_TS, OGG, QTFF, WEBM, Mp4OutputFormat, WebMOutputFormat,
  getFirstEncodableAudioCodec, getFirstEncodableVideoCodec,
} from "mediabunny";

type VideoReader = (start: number, end: number) => Promise<Uint8Array>;
const MiB = 1024 * 1024;

// Retain seek indexes, including writes back into the header. Bound the
// temporary output, independently of the size of the original download.
function previewTarget(signal: AbortSignal) {
  const pages: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const target = new StreamTarget(new WritableStream({
    write({ data, position }) {
      signal.throwIfAborted();
      if (position + data.length > 96 * MiB) throw Error("Preview too large");
      length = Math.max(length, position + data.length);
      while (data.length) {
        const index = Math.floor(position / MiB);
        const offset = position % MiB;
        const n = Math.min(data.length, MiB - offset);
        (pages[index] ??= new Uint8Array(MiB)).set(data.subarray(0, n), offset);
        data = data.subarray(n);
        position += n;
      }
    },
  }));
  return {target, file: (type: string) => new Blob(pages).slice(0, length, type)};
}

export async function compatiblePreview(size: number, file: Blob | VideoReader, signal: AbortSignal,
  probe: Pick<HTMLVideoElement, "canPlayType">, progress: (percent: number) => void) {
  signal.throwIfAborted();
  const source = file instanceof Blob ? new BlobSource(file) : new CustomSource({
    getSize: () => size,
    prefetchProfile: "fileSystem",
    read: (start, end) => new ReadableStream<Uint8Array>({
      async pull(controller) {
        signal.throwIfAborted();
        const bytes = await file(start, Math.min(end, start + MiB));
        if (!bytes.length) throw Error("Missing video data");
        controller.enqueue(bytes);
        start += bytes.length;
        if (start >= end) controller.close();
      },
    }),
  });
  const input = new Input({ formats:[MP4, QTFF, WEBM, MATROSKA, MPEG_TS, OGG], source });
  let conversion: Conversion | undefined;
  function cancel() {
    void conversion?.cancel().catch(() => {});
    input.dispose();
  }
  signal.addEventListener("abort", cancel, {once:true});
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const codec = await video?.getCodec();
    if (!video || !codec) throw Error("Unsupported video");
    const webm = ["vp8", "vp9", "av1"].includes(codec) &&
      !!probe.canPlayType('video/webm; codecs="' + (codec === "av1" ? "av01.0.04M.08" : codec) + '"');
    const format = webm ? new WebMOutputFormat() : new Mp4OutputFormat({fastStart:false});
    const {target, file: result} = previewTarget(signal);
    const output = new Output({ format, target });

    // Copy compatible tracks losslessly. Request conversion only for a
    // codec the current player cannot use in the destination container.
    const parameter = await video.getCodecParameterString();
    const copy = webm || (format.getSupportedVideoCodecs().includes(codec) && parameter &&
      probe.canPlayType('video/mp4; codecs="' + parameter + '"'));
    const width = await video.getDisplayWidth(), height = await video.getDisplayHeight();
    const scale = Math.min(1, 1280 / Math.max(width, height));
    const dimensions = {width:Math.max(2,Math.round(width * scale / 2)*2),
      height:Math.max(2,Math.round(height * scale / 2)*2)};
    const encode = copy ? null : await getFirstEncodableVideoCodec(["avc"], dimensions);
    if (!copy && !encode) throw Error("No compatible encoder");
    const audioCodec = await audio?.getCodec();
    const copyAudio = !audio || (webm ? audioCodec === "opus" || audioCodec === "vorbis" : audioCodec === "aac");
    const audioEncoder = copyAudio ? null : await getFirstEncodableAudioCodec(webm ? ["opus"] : ["aac","opus"]);
    if (!copyAudio && !audioEncoder) throw Error("No compatible audio encoder");

    signal.throwIfAborted();
    conversion = await Conversion.init({
      input, output, tracks:"primary", showWarnings:false, tags:{},
      video: encode ? {codec:encode, ...dimensions, fit:"contain", bitrate:2_500_000, forceTranscode:true} : {},
      audio: audioEncoder ? {codec:audioEncoder, bitrate:128_000, forceTranscode:true} : {},
    });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(video) ||
        (audio && !conversion.utilizedTracks.includes(audio))) throw Error("Missing playback track");
    conversion.onProgress = value => progress(Math.min(100, Math.floor(value * 100)));
    signal.throwIfAborted();
    await conversion.execute();
    signal.throwIfAborted();
    return result(webm ? "video/webm" : "video/mp4");
  } finally {
    signal.removeEventListener("abort", cancel);
    input.dispose();
  }
}
