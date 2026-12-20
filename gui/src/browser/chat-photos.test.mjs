import assert from "node:assert/strict";
import test from "node:test";
import { preparePhotos, takePhoto } from "./chat-photos.ts";

const image = (name, byte) => new File([new Uint8Array([byte])], name, { type:"image/jpeg" });

test("snapshot a phone selection before the picker changes and keep its order and bytes", async () => {
  const first = image("image.jpg", 1);
  const files = [first, image("image.jpg", 2), image("third.jpg", 3)];
  const progress = [];
  const copying = preparePhotos(files, true, async item => {
    item.preview = "jpeg";
  }, (i, n) => progress.push([i, n]));
  files.length = 0;
  const { items, failed } = await copying;
  assert.deepEqual(failed, []);
  assert.deepEqual(progress, [[1,3], [2,3], [3,3]]);
  assert.equal(items[0].photo.type, first.type);
  assert.deepEqual(items.map(i => i.name), ["image.jpg", "image.jpg", "third.jpg"]);
  assert.deepEqual(items.map(i => new Uint8Array(i.photo.bytes)[0]), [1,2,3]);
  assert.ok(items.every(i => i.preview === "jpeg"));
});

test("one unavailable photo does not discard its neighbors or copy a large non-photo", async () => {
  const bad = image("expired.jpg", 0);
  bad.arrayBuffer = async () => { throw new Error("unavailable"); };
  const doc = new File(["data"], "work.pdf", { type:"application/pdf" });
  const { items, failed } = await preparePhotos([image("a.jpg",1),bad,doc,image("b.jpg",2)],
    false, async () => {}, () => {});
  assert.deepEqual(failed, ["expired.jpg"]);
  assert.deepEqual(items.map(i => i.name), ["a.jpg","work.pdf","b.jpg"]);
  assert.equal(items[1].blob, doc);
});

test("phone library videos keep their original file without photo decoding", async () => {
  for (const type of ["video/quicktime", ""]) {
    const clip = new File(["video"], "Phone.MOV", { type });
    const {items,failed} = await preparePhotos([clip], true, () => assert.fail("decoded as photo"), () => {});
    assert.deepEqual(failed, []);
    assert.equal(items[0].blob, clip);
  }
});

test("a camera with no frame cannot attach a blank image", async () => {
  await assert.rejects(takePhoto({videoWidth:0,videoHeight:0,readyState:0}), /Wait for the camera/);
});
