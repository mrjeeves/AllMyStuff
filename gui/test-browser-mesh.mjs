// Exercise the generated browser runtime with real WebRTC and a loopback
// Nostr relay. No real account, device, external venue, STUN or TURN.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { WebSocketServer } from "ws";

test("losing signaling preserves authenticated WebRTC and rejoining does not redial", { timeout: 45_000 }, async t => {
  const server = createServer(async (req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    const file = req.url.slice(1);
    if (/^[\w.-]+\.(js|wasm)$/.test(file)) {
      try {
        const data = await readFile(new URL("./dist-browser/app/runtime/" + file, import.meta.url));
        return res.writeHead(200, { "Content-Type": file.endsWith(".wasm") ? "application/wasm" : "text/javascript" }).end(data);
      } catch { /* 404 below */ }
    }
    res.writeHead(404).end();
  });
  const relay = new WebSocketServer({ server });
  t.after(() => {
    for (const socket of relay.clients) socket.terminate();
    relay.close();
    server.closeAllConnections();
    server.close();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = "127.0.0.1:" + server.address().port;
  let outage = false;
  let subscriptions = 0;
  let offers = 0;
  const presence = new Map();
  relay.on("connection", socket => {
    if (outage) return socket.close();
    socket.on("message", raw => {
      const [kind, data] = JSON.parse(raw);
      if (kind === "REQ") {
        if (data === "presence") {
          subscriptions++;
          for (const event of presence.values()) socket.send(JSON.stringify(["EVENT", data, event]));
        }
        socket.send(JSON.stringify(["EOSE", data]));
      } else if (kind === "EVENT") {
        const message = JSON.parse(data.content);
        if (message.kind === "offer") offers++;
        const announce = message.kind === "announce";
        if (announce) presence.set(message.from, data);
        for (const peer of relay.clients) {
          if (socket !== peer && peer.readyState === 1) {
            peer.send(JSON.stringify(["EVENT", announce ? "presence" : "negotiation", data]));
          }
        }
      }
    });
  });
  const browser = await chromium.launch({ channel: process.env.AMS_TEST_BROWSER || "chrome", headless: true });
  t.after(() => browser.close());
  const pages = await Promise.all(["alice", "bob"].map(async name => {
    const page = await browser.newPage();
    page.on("pageerror", error => t.diagnostic(error.message));
    await page.goto("http://" + host);
    await page.evaluate(async ({ host, name }) => {
      const sdk = await import("/ams-browser.js");
      const key = await sdk.createBrowserIdentity(name);
      const identity = { ...key, ...await sdk.describeBrowserIdentity(key) };
      window.state = { peers: [], lost: 0, disconnects: 0, messages: [], status: [] };
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          this.addEventListener("close", () => state.disconnects++);
        }
      };
      window.mesh = sdk.joinBrowserMesh(sdk.browserMeshConfig("test-mesh", "ws://" + host),
        identity, {
          onDevices(peers) {
            if (state.peers.length && !peers.length) state.lost++;
            state.peers = peers;
          },
          onStatus(phase, detail) { state.status.push([phase, detail]); },
          onChannel(_id, channel, payload) {
            if (channel === "test") state.messages.push(payload);
          },
        });
    }, { host, name });
    return page;
  }));
  const [alice, bob] = pages;
  async function wait(page, check) {
    try { await page.waitForFunction(check, null, { timeout: 12_000 }); }
    catch (error) {
      t.diagnostic(JSON.stringify(await page.evaluate(() => state)));
      throw error;
    }
  }
  await Promise.all(pages.map(page => wait(page, () => state.peers[0]?.dataProtection === "hybrid_tls")));
  const initial = offers;
  assert.ok(initial > 0);
  outage = true;
  for (const socket of relay.clients) socket.terminate();
  await Promise.all(pages.map(page => wait(page, () => state.disconnects === 1 && state.peers.length === 1)));
  assert.equal(await alice.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "during outage")), true);
  await wait(bob, () => state.messages[0] === "during outage");
  assert.equal(await bob.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "reply")), true);
  await wait(alice, () => state.messages[0] === "reply");
  assert.equal(relay.clients.size, 0);
  outage = false;
  const start = Date.now();
  while (subscriptions < 4 && Date.now() - start < 10_000) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(subscriptions >= 4, "both signaling subscriptions recovered");
  assert.equal(await alice.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "after reconnect")), true);
  await wait(bob, () => state.messages[1] === "after reconnect");
  assert.equal(offers, initial, "no new SDP negotiation");
  for (const page of pages) {
    assert.equal(await page.evaluate(() => state.lost), 0);
  }
  await Promise.all(pages.map(page => page.evaluate(() => mesh.close())));
});
