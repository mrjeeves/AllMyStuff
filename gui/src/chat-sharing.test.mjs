import assert from "node:assert/strict";
import test from "node:test";
import { chatShortcut, readShortcut, appIds, shortcutPanels } from "./task-navigation.ts";
import { sendPhoneFile } from "./chat-upload.ts";

test("Chat shortcuts round-trip only known destinations and cannot include commands or host details", () => {
  for (const page of appIds) assert.equal(readShortcut(chatShortcut({ page }))?.page, page);
  for (const panel of Object.keys(shortcutPanels))
    assert.equal(readShortcut(chatShortcut({ page: "settings", panel }))?.panel, panel);
  assert.equal(readShortcut("ams://open/settings/apps/remote")?.settingsFor, "remote");
  for (const path of [
    "constructor",
    "__proto__",
    "userApp",
    "settings/dev_tools",
    "settings/danger",
    "settings/apps/foo",
    "settings/apps/chat?x=1",
    "remote/host",
    "remote?connect=1",
    "remote#id",
    "remote/",
    "remote\n",
  ])
    assert.equal(readShortcut("ams://open/" + path), undefined);
  assert.equal(readShortcut("AMS shortcut · Settings\nams://open/remote"), undefined);
});

test("mobile attachments send exact bytes in bounded chunks and cancel on identity changes", async () => {
  const bytes = Uint8Array.from({ length: 404001 }, (_, i) => i % 256);
  for (const file of [{ photo: { bytes: bytes.buffer, type: "image/png" } }, { blob: new Blob([bytes]) }]) {
    const parts = [];
    const request = async (p) => {
      if (p.action === "mobile_begin") {
        assert.equal(p.size, bytes.length);
        return "stage";
      }
      if (p.action === "mobile_chunk") {
        assert.equal(p.stage, "stage");
        assert.ok(p.chunk.length <= 256 * 1024);
        parts.push(Buffer.from(p.chunk, "base64"));
        return;
      }
      assert.equal(p.action, "send");
      assert.deepEqual(p.file, { name: "test.png", preview: "jpeg", stage: "stage" });
      return "own";
    };
    assert.equal(
      await sendPhoneFile(
        { ...file, name: "test.png", preview: "jpeg" },
        { thread: "own" },
        request,
        () => true
      ),
      "own"
    );
    assert.deepEqual(Buffer.concat(parts), Buffer.from(bytes));
  }
  const actions = [];
  await assert.rejects(
    sendPhoneFile(
      { blob: new Blob([bytes]) },
      {},
      async (p) => {
        actions.push(p.action);
        return "id";
      },
      () => actions.length < 2
    ),
    /Chat changed/
  );
  assert.deepEqual(actions, ["mobile_begin", "mobile_chunk", "mobile_cancel"]);
});
