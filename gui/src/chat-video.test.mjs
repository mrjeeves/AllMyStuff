import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { videoMime } from "./chat-video.ts";
import { compatiblePreview } from "./chat-video-preview.ts";

test("Chat recognizes camera formats, not paths disguised as videos", () => {
  assert.equal(videoMime("My phone.MOV"), "video/quicktime");
  assert.equal(videoMime("Movie.mKv"), "video/x-matroska");
  assert.equal(videoMime("cam.M2TS"), "video/mp2t");
  for (const file of ["file.ts", "clip.mp4.exe", "clip.constructor", "mp4", ""]) {
    assert.equal(videoMime(file), "");
  }
});

test("the native preview reader uses local byte ranges and respects cancellation", async () => {
  const bytes = await readFile(new URL("../test-fixtures/chat-colors.webm", import.meta.url));
  const controller = new AbortController();
  const ranges = [];
  const read = async (start, end) => {
    ranges.push([start, end]);
    return new Uint8Array(bytes.subarray(start, end));
  };
  const preview = () => compatiblePreview(bytes.length, read, controller.signal,
    {canPlayType: () => "probably"}, () => {});
  const blob = await preview();
  assert.equal(blob.type, "video/webm");
  assert.ok(blob.size > 0 && ranges.length);
  assert.ok(ranges.every(([start,end]) => start >= 0 && start < end && end <= bytes.length));
  const count = ranges.length;
  controller.abort();
  await assert.rejects(preview(), {name:"AbortError"});
  assert.equal(ranges.length, count);
});
