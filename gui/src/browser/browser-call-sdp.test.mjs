import test from "node:test";
import assert from "node:assert/strict";
import { localCallDescription, nativeCallDescription } from "./browser-call-sdp.mjs";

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

const vp8 = "m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\na=sendrecv\r\n";
const audio = "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n";
const data = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";

for (const type of ["offer", "answer"]) {
  test(`WebKit ${type} retries a decode-only H.264 lane before setting local SDP`, async () => {
    const video = { direction: "sendrecv" };
    const calls = [];
    const pc = {
      remoteDescription: type === "answer" ? { sdp: lane + audio + data } : null,
      [type === "offer" ? "createOffer" : "createAnswer"]() {
        calls.push(video.direction);
        const sdp = (video.direction === "sendrecv" ? vp8 : lane + "a=recvonly\r\n") + audio + data;
        return { type, sdp };
      },
    };
    const result = await localCallDescription(pc, type, video);
    assert.deepEqual(calls, ["sendrecv", "recvonly"]);
    assert.equal(video.direction, "recvonly");
    assert.equal(result.sdp, lane + "a=recvonly\r\n" + audio + data);
  });
}

test("keep bidirectional H.264, browser answers and data-only calls unchanged", async () => {
  for (const [remote, local, video] of [
    [lane, lane + audio + data, { direction: "sendrecv" }],
    [vp8, vp8 + audio + data, { direction: "sendrecv" }],
    [data, data, undefined],
  ]) {
    let calls = 0;
    const answer = { type: "answer", sdp: local };
    const pc = { remoteDescription: { sdp: remote }, createAnswer() { calls++; return answer; } };
    assert.equal(await localCallDescription(pc, "answer", video), answer);
    assert.equal(calls, 1);
    if (video) assert.equal(video.direction, "sendrecv");
  }
});

test("an unusable or failed retry preserves the original description and direction", async () => {
  for (const retry of [() => { throw new Error("Unsupported"); }, () => vp8,
    () => lane.replaceAll("packetization-mode=1", "packetization-mode=0"),
    () => lane.replace("m=video 9", "m=video 0"), () => vp8 + lane]) {
    const video = { direction: "sendrecv" };
    const offer = { type: "offer", sdp: vp8 + audio + data };
    let calls = 0;
    const pc = { createOffer() { return ++calls === 1 ? offer : { type: "offer", sdp: retry() }; } };
    assert.equal(await localCallDescription(pc, "offer", video), offer);
    assert.equal(video.direction, "sendrecv");
    assert.equal(calls, 2);
  }
});
