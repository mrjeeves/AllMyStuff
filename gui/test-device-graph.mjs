// Run against the desktop UI's built-in demo fleet, without a live node.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

test("drag-to-share folds the existing graph, restores it and targets the selected fleet", async t => {
  const server = await createServer({
    root: fileURLToPath(new URL(".", import.meta.url)),
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    optimizeDeps: { entries: ["index.html"] },
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ channel: process.env.AMS_TEST_BROWSER || "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 825 } });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('button[title="Devices"]').click();

  const graph = page.locator(".device-map .scroller");
  const source = graph.locator('.node[data-node-id="this"]');
  const target = graph.locator('.section[data-section-key="fleet:person:alex"]');
  const unknown = graph.locator('.section.unknown .section-head');
  await unknown.click();
  await graph.evaluate(el => el.scrollTop = 100);
  const header = await target.locator(".section-head").elementHandle();
  async function drag() {
    const box = await source.boundingBox();
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(x + 15, box.y + 5);
    await source.waitFor({ state: "hidden" });
    assert.equal(await graph.locator('.section-head[aria-expanded="true"]').count(), 0);
    assert(await header.isVisible());
    const dest = await header.boundingBox();
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2);
    await graph.locator('.section.dragover[data-section-key="fleet:person:alex"]').waitFor();
  }
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await source.waitFor();
  assert.equal(await unknown.getAttribute("aria-expanded"), "false");
  assert.equal(await graph.evaluate(el => el.scrollTop), 100);
  assert.equal(await page.getByRole("dialog").count(), 0);

  await drag();
  await page.mouse.up();
  const share = page.getByRole("dialog");
  assert.equal(await share.getByLabel("Share from").inputValue(), "this");
  assert.equal(await share.getByLabel("Share with").inputValue(), "alex");
  await source.waitFor();
  assert.equal(await unknown.getAttribute("aria-expanded"), "false");
  assert.equal(await graph.evaluate(el => el.scrollTop), 100);
});
