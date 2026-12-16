// The native camera lane is H.264 even when the WebRTC engine offers
// VP8 first. Chrome can pick that first send codec before the transceiver
// exists for setCodecPreferences(). Prefer the offered mode-1 H.264
// payloads up front, retaining their profile, payload IDs and ordering.
//
// MyOwnMesh 0.4.1 skips empty RTP probes but requires contiguous sequence
// numbers to assemble H.264. Chrome's transport-wide bandwidth probes on
// this SSRC can therefore strand the decoder after its first keyframe.
// Omit that extension on the native call lane only. Keep other feedback,
// audio, additional receive lanes and browser links intact.
export function nativeCallDescription(description) {
  const { type, sdp } = description;
  if (!sdp?.includes("msid:myownmesh video-0")) return description;
  const updated = sdp.split(/(?=^m=)/m).map(section => {
    if (!section.startsWith("m=video ") ||
        !/^a=msid:myownmesh video-0\s*$/m.test(section)) return section;

    const h264 = new Set();
    const mode1 = new Set();
    for (const line of section.split(/\r?\n/)) {
      const codec = /^a=rtpmap:(\d+) H264\/90000\s*$/i.exec(line);
      if (codec) h264.add(codec[1]);
      const params = /^a=fmtp:(\d+) (.+)/.exec(line);
      if (params && /(?:^|;)\s*packetization-mode=1\s*(?:;|$)/.test(params[2])) mode1.add(params[1]);
    }
    const supported = id => h264.has(id) && mode1.has(id);
    if (![...h264].some(supported)) return section;
    const lane = section.replace(/^a=extmap:\d+(?:\/\w+)? http:\/\/www\.ietf\.org\/id\/draft-holmer-rmcat-transport-wide-cc-extensions-01[ \t]*\r?\n/gm, "");
    if (type !== "offer") return lane;
    return lane.replace(/^(m=video \S+ \S+ )(.+)/, (_, prefix, list) => {
      const ids = list.trim().split(/\s+/);
      return prefix + [...ids.filter(supported), ...ids.filter(id => !supported(id))].join(" ");
    });
  }).join("");
  return { ...description, sdp: updated };
}
