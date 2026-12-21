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

    const supported = modeOneH264(section);
    if (!supported.size) return section;
    const lane = section.replace(/^a=extmap:\d+(?:\/\w+)? http:\/\/www\.ietf\.org\/id\/draft-holmer-rmcat-transport-wide-cc-extensions-01[ \t]*\r?\n/gm, "");
    if (type !== "offer") return lane;
    return lane.replace(/^(m=video \S+ \S+ )(.+)/, (_, prefix, list) => {
      const ids = list.trim().split(/\s+/);
      return prefix + [...ids.filter(id => supported.has(id)), ...ids.filter(id => !supported.has(id))].join(" ");
    });
  }).join("");
  return { ...description, sdp: updated };
}

function modeOneH264(section) {
  const h264 = new Set();
  const mode1 = new Set();
  for (const line of section.split(/\r?\n/)) {
    const codec = /^a=rtpmap:(\d+) H264\/90000\s*$/i.exec(line);
    if (codec) h264.add(codec[1]);
    const params = /^a=fmtp:(\d+) (.+)/.exec(line);
    if (params && /(?:^|;)\s*packetization-mode=1\s*(?:;|$)/.test(params[2])) mode1.add(params[1]);
  }
  return new Set([...h264].filter(id => mode1.has(id)));
}

function offersH264(description) {
  const video = description.sdp?.split(/(?=^m=)/m).find(s => s.startsWith("m=video "));
  if (!video || video.startsWith("m=video 0 ") || /^a=(inactive|sendonly)\s*$/m.test(video)) return false;
  const ids = modeOneH264(video);
  return video.split(/\r?\n/, 1)[0].split(/\s+/).slice(3).some(id => ids.has(id));
}

// WebKit can decode H.264 but omit it from sendrecv when no encoder is
// available. MyOwnMesh binds its H.264 track when applying the description.
// A VP8-only result then prevents even the data channel from connecting.
// Try receive-only once, before committing or signaling either description.
export async function localCallDescription(pc, type, video) {
  const create = () => type === "offer" ? pc.createOffer() : pc.createAnswer();
  const original = await create();
  if (video?.direction !== "sendrecv" || offersH264(original)) return original;
  if (type === "answer" && !pc.remoteDescription?.sdp?.includes("msid:myownmesh video-0")) return original;

  try {
    video.direction = "recvonly";
    const receiving = await create();
    if (offersH264(receiving)) return receiving;
  } catch {
    // Keep the initial result if the browser cannot change direction.
  }
  if (video.direction !== "sendrecv") video.direction = "sendrecv";
  return original;
}
