import test from "node:test";
import assert from "node:assert/strict";
import { nativeCallDescription } from "./browser-call-sdp.mjs";

const twcc = "a=extmap:1 http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01\r\n";
const media = "m=video 9 UDP/TLS/RTP/SAVPF 96 98 102 125\r\n";
const lane = media + twcc + [
  "a=rtpmap:96 VP8/90000", "a=rtpmap:98 H264/90000", "a=fmtp:98 packetization-mode=0",
  "a=rtpmap:102 H264/90000", "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f",
  "a=rtpmap:125 H264/90000", "a=fmtp:125 packetization-mode=1",
  "a=rtcp-fb:102 nack pli", "a=msid:myownmesh video-0", "",
].join("\r\n");

test("native call offer prefers both offered mode-1 H264 profiles on lane zero only", () => {
  const rest = lane.replace("video-0", "video-1") + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" + twcc;
  const sdp = "v=0\r\n" + lane + rest;
  const result = nativeCallDescription({ type: "offer", sdp });
  assert.equal(result.sdp, "v=0\r\n" + lane.replace("96 98 102 125", "102 125 96 98").replace(twcc, "") + rest);
});

test("native answer keeps the negotiated payload order", () => {
  const result = nativeCallDescription({ type: "answer", sdp: lane });
  assert.equal(result.sdp, lane.replace(twcc, ""));
});

test("leave browsers, unrelated streams and unsupported codecs alone", () => {
  for (const sdp of [lane.replace("myownmesh", "browser"), lane.replace("video-0", "video-01"),
    lane.replaceAll("packetization-mode=1", "packetization-mode=0")]) {
    const offer = { type: "offer", sdp };
    assert.equal(nativeCallDescription(offer).sdp, sdp);
  }
});
