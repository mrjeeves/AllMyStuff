// Run against the desktop UI's built-in demo fleet, without a live node.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { checkSecurity } from "./test-security.mjs";

// Reuse the transformed modules across the suite. Reloading the whole app
// in a new Vite instance per test exhausts the CI worker's heap. Browsers
// and their storage, network stubs and demo fleets stay isolated per test.
let demoServer;
after(async () => { if (demoServer) await (await demoServer).close(); });

async function startDemoServer() {
  const server = await createServer({
    root: fileURLToPath(new URL(".", import.meta.url)),
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    optimizeDeps: { entries: ["index.html"] },
  });
  await server.listen();
  return server;
}

async function desktopDemo(t, options = {}) {
  const server = await (demoServer ??= startDemoServer());
  const browser = await chromium.launch({ channel: process.env.AMS_TEST_BROWSER || "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1320, height: 825 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("allmystuff.rooms.v1",
    JSON.stringify([{id:"room:this:legacy", name:"Legacy room", owner:"this", members:["this"]}])));
  await page.goto(server.resolvedUrls.local[0]);
  // Let a cold Vite start finish before tests set shorter interaction timeouts.
  await page.getByRole("button", {name:"Settings", exact:true}).first().waitFor();
  return {page, errors, server, browser};
}

test("PIN lock follows live windows and survives stale or full browser storage", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(10000);
  await checkSecurity(page);
  assert.deepEqual(errors, []);
});

test("Saving a PIN requires a verified backup and persists the selected lock mode", async t => {
  const {page, errors} = await desktopDemo(t, {viewport:{width:390,height:844}});
  page.setDefaultTimeout(7000);
  const click = name => page.getByRole("button", { name, exact: true }).first().click();
  const open = () => page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.openTask("security");
  });
  await open();
  await page.evaluate(() => {
    let attempt = 0;
    Object.defineProperty(window, "showSaveFilePicker", { value: async () => {
      attempt++;
      if (attempt === 1) throw new DOMException("Cancelled", "AbortError");
      let data = attempt === 2 ? "existing" : "";
      return {
        getFile: async () => new File([data], "recovery.json"),
        createWritable: async () => ({
          write: async text => { data = attempt === 3 ? "incomplete" : text },
          close: async () => {},
        })
      };
    }});
  });
  await page.getByLabel("New PIN · 4–12 digits").fill("6324");
  await page.getByLabel("Confirm PIN", {exact:true}).fill("6324");
  await click("Continue to recovery file");
  const activate = () => click("Save file & activate PIN");
  for (const result of [/Save cancelled/, /Choose a new filename/, /Couldn’t verify/]) {
    await activate();
    await page.getByText(result).waitFor();
    await page.getByText("PIN not active yet").waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("ams.apps.preview.v1") || "[]")
      .some(r => r.id === ":security/policy")), false);
  }
  await activate();
  await page.getByText("✓ PIN active").waitFor();
  await page.getByText("Saved · Lock screen off").waitFor();
  await page.getByText("Security & failed unlock reports").waitFor();
  await page.getByText("Revealing or copying the fleet key").waitFor();
  // A fresh launch with the optional lock disabled still gates Security.
  await page.reload();
  await page.getByRole("button", {name:"Settings",exact:true}).first().waitFor();
  await open();
  await page.getByLabel("Fleet PIN for Security").fill("6324");
  assert.equal(await page.locator("dialog.lock[open]").count(),0);
  await click("Unlock Security");
  await page.getByText("Saved · Lock screen off").waitFor();
  await page.getByLabel("Use the AMS lock screen").check();
  await page.getByText(/Unsaved changes/).waitFor();
  await page.getByLabel("Current PIN",{exact:true}).fill("6324");
  await click("Save settings");
  await page.getByText("PIN settings saved.").waitFor();
  await page.getByText("Saved · Lock screen on · 30 min idle").waitFor();
  await page.reload();
  await page.locator("dialog.lock[open]").waitFor();
  await page.getByLabel("Fleet PIN",{exact:true}).fill("6324");
  await click("Unlock");
  await page.locator("dialog.lock[open]").waitFor({state:"hidden"});
  await open();
  await page.getByLabel("Fleet PIN for Security").fill("6324");
  await click("Unlock Security");
  await page.getByText("Saved · Lock screen on · 30 min idle").waitFor();
  assert.deepEqual(errors, []);
});

test("Idle device discovery lets its animations finish while it keeps looking", async t => {
  const {page, errors} = await desktopDemo(t);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    for (const node of app.catalog.nodes) if (node.claimable) node.claimable = false;
    app.openTask("networking");
  });
  const discovery = page.getByRole("region", {name:"Device claiming"}).getByRole("status")
    .filter({hasText:"Looking for devices"});
  await discovery.waitFor({timeout:5000});
  // Include the icon's pseudo-element without sleeping through the intro.
  assert.ok(await discovery.evaluate(el => el.getAnimations({subtree:true})
    .every(animation => Number.isFinite(animation.effect.getComputedTiming().endTime))));
  assert.deepEqual(errors,[]);
});

test("Networking previews mesh switches on hover and opens the Settings tab on click", async t => {
  const {page, errors} = await desktopDemo(t, { viewport: {width:1500,height:825} });
  page.setDefaultTimeout(5000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    const contact = (id, name, bridge) => ({id, contact:{name, peer:id, fleet:"dev-demo"}, bridge});
    const grants = [contact("original", "Studio", "on")];
    const destinations = [contact("desk", "Workshop", "off"), contact("spare", "Laptop", "on")];
    app.direct = {...app.direct, links:[{
      id:"friend", number:"123456789",
      local:{anchor:"other",fleet:true,name:"Us",devices:[{key:"other",label:"Office PC"}]},
      remote:{anchor:"riley",fleet:true,name:"Riley",devices:[{key:"riley",label:"Studio PC"}]},
    }]};
    registerBrowserBackend({
      fleet_management: ({input}) => {
        if (input.kind === "settings") grants[0].bridge = input.edit.state;
        return {grants, destinations};
      },
      mesh_peers: () => ({peers:[{device_id:"original-ABCDE",status:"active"}]}),
    });
    app.networks = [{network_id:"studio",config_id:"studio",label:"Studio"}];
  });
  const button = page.locator(".topbar").getByRole("button", {name:"Networking", exact:true});
  const menu = page.getByRole("menu", {name:"Your meshes"});
  await button.hover();
  await menu.waitFor();
  await menu.getByRole("button",{name:"Manage Networking"}).waitFor();
  const rect = await button.boundingBox();
  await page.mouse.move(rect.x + rect.width/2, rect.y + rect.height + 2);
  const toggle = menu.getByRole("switch", {name:"Disable Studio"});
  await toggle.click();
  await menu.getByRole("switch", {name:"Enable Studio"}).waitFor();
  assert.equal(await button.getAttribute("aria-current"),null);
  await page.mouse.move(750,300);
  await menu.waitFor({state:"hidden"});
  await button.press("ArrowUp");
  await menu.waitFor();
  assert.ok(await menu.evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press("Escape");
  await menu.waitFor({state:"hidden"});
  assert.ok(await button.evaluate(el => el === document.activeElement));
  await button.hover();
  await menu.waitFor();
  await button.click();
  const settings = page.getByRole("region", {name:"Settings",exact:true});
  const networking = settings.locator(".content.networking");
  await networking.getByRole("region",{name:"Join a mesh"}).waitFor();
  const tab = settings.getByRole("navigation").getByRole("button",{name:"Networking",exact:true});
  assert.equal(await tab.getAttribute("aria-current"),"page");
  assert.equal(await page.locator('.tasks [aria-label="Join a mesh"]').count(),0);
  assert.equal(await button.getAttribute("aria-current"), "page");
  const fleet = page.getByRole("region", {name:"Fleet",exact:true});
  await fleet.getByText("Full Mesh", {exact:true}).waitFor();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    app.ownedFleet.topology = {kind:"ring", n_preferred:3};
    for (const node of app.catalog.nodes) node.online = node.id !== "desk";
  });
  await fleet.getByText("Ring", {exact:true}).waitFor();
  await fleet.getByText("4 of 5 online").waitFor();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.catalog.nodes.find(n => n.id === "desk").online = true;
  });
  await fleet.getByText("5 of 5 online").waitFor();
  const region = name => page.getByRole("region", {name,exact:true});
  await region("Device claiming").getByText("More options").waitFor();
  const bridges = region("Fleet bridges");
  const summary = bridges.locator("summary");
  await summary.getByText("1 / 3 online").waitFor();
  assert.equal(await bridges.locator("details").getAttribute("open"), null);
  for (const [left, right] of [["Join a mesh","Device claiming"],["Venues","Fleet"]]) {
    const l = await region(left).boundingBox(), r = await region(right).boundingBox();
    assert.ok(l.x < r.x && Math.abs(l.y - r.y) < 1, left + " next to " + right);
  }
  const right = await region("Fleet").boundingBox(), next = await bridges.boundingBox();
  assert.ok(Math.abs(right.x - next.x) < 1 && next.y > right.y + right.height);
  await summary.click();
  const direct = bridges.getByRole("article",{name:"Riley’s fleet"});
  await direct.getByText("Manage on Office PC").waitFor();
  assert.equal(await direct.getByRole("switch").count(),0);
  assert.equal(await direct.getByRole("button",{name:"Disconnect"}).count(),0);
  for (const state of ["Online","Paused","Offline"]) await bridges.getByText(state,{exact:true}).waitFor();
  await bridges.getByRole("switch", {name:"Manager bridge for Studio"}).click();
  await summary.getByText("0 / 3 online").waitFor();
  async function expectSection(name) {
    const title = settings.locator("details[open] > summary").filter({hasText:name});
    await title.waitFor();
    await page.waitForFunction(name => {
      const row = document.activeElement;
      return row?.matches("summary") && row.textContent.includes(name)
        && row.getBoundingClientRect().top >= 0 && row.getBoundingClientRect().bottom <= innerHeight;
    }, name);
    assert.ok(await settings.locator(".content").evaluate(el => el.scrollTop > 0));
    await page.keyboard.press("Escape");
    await networking.waitFor();
  }
  await page.setViewportSize({width: 1080, height: 560});
  assert.ok((await region("Device claiming").boundingBox()).y > (await region("Join a mesh").boundingBox()).y);
  assert.ok(await networking.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await bridges.getByRole("button", {name:"Fleet settings",exact:true}).first().click();
  await expectSection("External managers");
  await fleet.getByRole("button", {name:/Ring/}).click();
  await expectSection("Connection type");
  await fleet.getByRole("button", {name:"Fleet settings",exact:true}).click();
  await settings.waitFor();
  assert.equal(await settings.locator("details[open]").count(),0);
  await page.keyboard.press("Escape");
  await networking.waitFor();
  await settings.getByRole("button",{name:"Back",exact:true}).click();
  await settings.waitFor({state:"hidden"});
  assert.equal(await button.getAttribute("aria-current"),null);
  assert.equal(await menu.count(),0);
  await page.mouse.move(750,300);
  await button.click();
  // A quick click must also cancel the pending hover.
  await page.waitForTimeout(350);
  assert.equal(await menu.count(),0);
  assert.deepEqual(errors,[]);
});

test("App Status dismisses the notification suggestion on this device without changing alert settings", async t => {
  const {page, errors}=await desktopDemo(t,{viewport:{width:1000,height:740}});
  page.setDefaultTimeout(6000);
  const widget=page.getByRole("article",{name:"App Status"}).first();
  const dismiss=widget.getByRole("button",{name:"Dismiss notification suggestion"});
  await dismiss.waitFor();
  if (process.env.AMS_SHOTS) await widget.screenshot({path:process.env.AMS_SHOTS+"/notification-suggestion.png"});
  await dismiss.click();
  await widget.getByRole("button",{name:"Open Agents"}).waitFor();
  assert.equal(await widget.getByRole("button",{name:"Set up notifications"}).count(),0);
  await page.reload();
  await widget.getByRole("button",{name:"Open Agents"}).waitFor();
  assert.equal(await dismiss.count(),0);
  assert.equal(await widget.getByRole("button",{name:"Set up notifications"}).count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("ams.notifications.v1")),null);
  assert.deepEqual(errors,[]);
});

test("App Status invites system notification opt-in and keeps the saved choice", async t => {
  const {page,errors}=await desktopDemo(t,{viewport:{width:1000,height:740}});
  page.setDefaultTimeout(6000);
  const widget=page.getByRole("article",{name:"App Status"}).first();
  const setup=widget.getByRole("button",{name:"Set up notifications"});
  await setup.waitFor();
  const shot=process.env.AMS_TRAFFIC_SHOT;
  if (shot) await widget.screenshot({path:shot+"-status.png"});
  await setup.click();
  const toggle=page.getByRole("switch",{name:/Show system notifications/});
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(),false);
  assert.equal(await page.evaluate(()=>localStorage.getItem("ams.notifications.v1")),null);
  await page.context().grantPermissions(["notifications"]);
  await toggle.click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem("ams.notifications.v1"))?.enabled);
  await page.reload();
  await widget.waitFor();
  assert.equal(await setup.count(),0);
  await widget.getByRole("button",{name:"Open Agents"}).waitFor();
  assert.deepEqual(errors,[]);
});

test("This Device shows each active connection’s share of current traffic and session totals", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    registerBrowserBackend({
      route_traffic: () => {
        const tick = window.sample = (window.sample ?? 0) + 1;
        return [
          {id:"drive", generation:1, received:tick*4000*1024, sent:tick*500*1024},
          {id:"site", generation:2, received:0, sent:tick*900*1024},
          {id:"site2", generation:3, received:tick*600*1024, sent:0},
          {id:"idle", generation:4, received:0, sent:0},
          {id:"closed", generation:5, received:tick*1024**3, sent:0},
        ];
      },
    });
    app.ownedFleet.network_id = "home";
    app.backendConnected = true;
    const me = app.localId;
    const mapping = {node:"kvm-ABCDE", port:443, site:"tcp:443", active:true};
    app.siteMappings = [
      {...mapping, node:"other", localPort:40001},
      {...mapping, port:5432, localPort:40002, active:false},
      {...mapping, localPort:47000},
    ];
    app.catalog.routes = [
      {id:"drive", media:"storage", from:"desk-ABCDE:drive-map:01", to:me+":storage-in", drive:{mount:"Z:",label:"Media"}},
      {id:"site", media:"generic", from:"kvm:site:tcp:443", to:me+":site-view:443-ab-12"},
      {id:"site2", media:"generic", from:"kvm:site:tcp:443", to:me+":site-view:443-ab-13"},
      {id:"idle", media:"generic", from:me+":site:tcp:5432", to:"desk:site-view:5432-ab-17"},
      {id:"closed", media:"generic", from:"kvm:site:tcp:5432", to:me+":site-view:5432-ab-13"},
      {id:"other", media:"storage", from:"desk:drive-map:02", to:"kvm:storage-in"},
    ];
    app.routeStates = {drive:{state:"active"},site:{state:"active"},closed:{state:"closed"}};
    app.openTask("device");
    window.dispatchEvent(new Event("focus"));
  });
  const card = page.getByRole("region",{name:"Network",exact:true});
  const drive = card.locator("details").filter({hasText:"Mapped drive · Z:"});
  await drive.getByText("75% of traffic").waitFor();
  assert.equal(await card.getByText("Site · localhost:47000").count(),2);
  assert.equal(await card.getByText("15% of traffic").count(),1);
  assert.equal(await card.getByText("10% of traffic").count(),1);
  assert.equal(await card.locator("summary").count(),4);
  await card.getByText("Idle",{exact:true}).waitFor();
  assert.equal(await card.getByText(/availability|observed/i).count(),0);
  const shot=process.env.AMS_TRAFFIC_SHOT;
  if (shot) await card.screenshot({path:shot+"-traffic.png"});
  await drive.locator("summary").click();
  for (const text of ["Sending","Receiving","Sent this session","Received this session"])
    await drive.getByText(text,{exact:true}).waitFor();
  assert.match(await drive.locator("dd").first().innerText(),/KB\/s|MB\/s/);
  if (shot) await card.screenshot({path:shot+"-detail.png"});
  await page.setViewportSize({width:390,height:790});
  if (shot) await card.screenshot({path:shot+"-phone.png"});
  assert.ok(await card.evaluate(el => el.scrollWidth<=el.clientWidth + 1));
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const me = app.localId;
    app.catalog.routes = [
      {id:"shared",media:"storage",from:me+":drive-map:03",to:"desk:storage-in"},
      {id:"host",media:"generic",from:me+":site:tcp:80",to:"desk:site-view:80-a-b"},
      {id:"term",media:"generic",from:"desk:terminal",to:me+":term-view:1"},
    ];
  });
  for (const label of ["Shared drive","Exposed site · Port 80","Terminal · Receiving"]) {
    await card.getByText(label,{exact:true}).waitFor();
  }
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.catalog.routes = []; });
  await card.getByText("No active connections.").waitFor();
  assert.deepEqual(errors,[]);
});

test("mobile task lists expand details in place and allow comparing Sharing maps", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(4200);
  await page.setViewportSize({width:390,height:750});
  const visit = task => page.evaluate(async task => {
    const {app} = await import("/src/store.svelte.ts");
    app.openTask(task);
  }, task);
  for (const task of ["remote","sites","terminal","sharing"]) {
    await visit(task);
    if (task === "remote") await page.getByRole("button", {name:"List", exact:true}).click();
    const share = task === "sharing";
    const rows = page.locator(share ? "#ams-inline-sharing button.person" :
      task === "terminal" ? ".tasks .term-card" : ".tasks .row");
    const panel = share ? ".share-map" : ".details";
    await rows.first().waitFor();
    const count = await rows.count();
    const chosen = rows.nth(count > 2 ? 1 : 0);
    await chosen.click();
    const below = chosen.locator(share ? "xpath=../following-sibling::*[1]" : "xpath=following-sibling::*[1]");
    assert.ok(await below.evaluate((el,selector) => el.matches(selector), panel), task);
    if (!share) assert.equal(await below.locator(".detail > header").count(), 0, task);
    assert.equal(await chosen.getAttribute("aria-expanded"), "true", task);
    if (task === "terminal") {
      await below.getByRole("button",{name:"Open terminal"}).waitFor();
    }
    assert.ok(await page.locator(".tasks .viewport").evaluate(v => v.scrollWidth <= v.clientWidth + 1),task);
    if (count > 1) {
      await rows.last().click();
      assert.equal(await chosen.getAttribute("aria-expanded"), share ? "true" : "false", task);
      if (share) await chosen.click();
    }
    await rows.last().click();
    assert.equal(await page.locator(".tasks " + panel).count(),0,task);
  }
  await page.setViewportSize({width:1320,height:825});
  await visit("remote");
  await page.locator(".split > .details").waitFor();
  assert.equal(await page.locator(".rows .details").count(),0);
  assert.deepEqual(errors,[]);
});

test("Networking joins selected venues and preserves independent presence on pause and resume", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    const venue = id => ({id,label:id,signaling:["wss://" + id + ".example"],stun:[],turn:[]});
    app.venues = [app.venues[0], venue("studio"), venue("lab"), venue("home")];
    app.networks = app.networkConfigs = app.disabledNets = [];
    app.backendConnected = true;
    app.syncMeshGraph = async () => {};
    window.routes = [];
    let saved, live;
    function refresh() {
      app.networkConfigs = live ? [saved] : [];
      app.disabledNets = live ? [] : [saved];
      app.networks = live ? [{config_id:saved.id,network_id:saved.network_id}] : [];
      window.routes.push(live ? [...saved.signaling.servers] : []);
    }
    registerBrowserBackend({
      mesh_network_add: ({config}) => { saved = config; live = true; refresh(); },
      mesh_network_update: ({config}) => { saved = config; refresh(); },
      network_set_enabled: ({enabled}) => { live = enabled; refresh(); },
    });
  });
  await page.getByRole("button", {name:"Networking",exact:true}).click();
  const join = page.getByRole("region", {name:"Join a mesh"});
  await join.getByRole("button",{name:/Public/}).click();
  await join.getByRole("textbox").fill("fieldtrip");
  await join.getByRole("button",{name:"Join mesh"}).click();
  const card = page.getByRole("region",{name:"Venues",exact:true});
  const copy = name => card.locator("article.venue").filter({has:page.getByRole("switch",{name:name+" venue"})});
  const lock = name => copy(name).getByRole("button",{name:/Sync Lock/});
  const toggle = name => copy(name).getByRole("switch",{name:"fieldtrip mesh"});
  const venue = name => copy(name).getByRole("switch",{name:name+" venue"});
  const routes = () => page.evaluate(() => window.routes.at(-1));
  const all = ["wss://studio.example", "wss://lab.example", "wss://home.example"];
  await lock("lab").waitFor();
  assert.deepEqual(await routes(),all);
  const pub = card.locator("article.venue").filter({has:page.getByRole("switch",{name:/Public .* venue/})});
  const publicMesh = pub.getByRole("switch",{name:"fieldtrip mesh"});
  assert.equal(await publicMesh.getAttribute("aria-checked"),"false");
  assert.equal(await card.locator(".sync.linked").count(),3);
  await lock("lab").hover();
  assert.equal(await card.locator(".related").count(),2);
  await lock("lab").click();
  await card.getByText(/could stay visible/).waitFor();
  await card.getByRole("button",{name:"Cancel"}).click();
  assert.equal(await lock("lab").getAttribute("aria-pressed"),"true");
  await lock("lab").click();
  await card.getByRole("button",{name:"Unlock",exact:true}).click();
  await toggle("studio").click();
  assert.deepEqual(await routes(),[all[1]]);
  assert.equal(await toggle("home").getAttribute("aria-checked"),"false");
  await venue("lab").click();
  assert.deepEqual(await routes(),[]);
  assert.equal(await toggle("lab").getAttribute("aria-checked"),"true");
  await toggle("home").click();
  assert.deepEqual(await routes(),[all[0],all[2]]);
  assert.deepEqual(await page.evaluate(() => window.routes.slice(-2)),[[],[all[0],all[2]]]);
  await venue("lab").click();
  assert.deepEqual(await routes(), all);
  await toggle("lab").click();
  assert.deepEqual(await routes(),[all[0],all[2]]);
  const prefs = await page.evaluate(async () => (await import("/src/venues.ts")).loadMeshSwitches().fieldtrip);
  assert.deepEqual(prefs,{unlocked:["lab"],off:["lab"],paused:false});
  await lock("lab").click();
  assert.deepEqual(await routes(),all);
  assert.equal(await card.locator(".sync.linked").count(),3);
  assert.equal(await publicMesh.getAttribute("aria-checked"),"false");
  await publicMesh.click();
  assert.deepEqual(await routes(),[...all,"wss://myownmesh.com"]);
  assert.equal(await card.locator(".sync.linked").count(),4);
  assert.deepEqual(errors,[]);
});

test("Fleet switches at every venue require an owner and confirm global changes inline", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const mesh = app.ownedFleet.network_id;
    const pub = app.venues[0];
    app.venues = [pub,{id:"work",label:"Work",signaling:["wss://work.example"],stun:[],turn:[]}];
    app.networks = [{network_id:"aaa",config_id:"another",label:"AAA"},{network_id:mesh,config_id:"fleet"}];
    app.networkConfigs = [{network_id:mesh,id:"fleet",signaling:{servers:pub.signaling}}];
    window.changes = [];
    app.updateNetworkServers = async (id, servers) => {
      window.changes.push(servers.signaling);
      app.networkConfigs[0].signaling.servers = servers.signaling;
      return true;
    };
  });
  await page.getByRole("button", {name:"Networking",exact:true}).click();
  const card = page.getByRole("region",{name:"Venues",exact:true});
  const pub = card.getByRole("switch",{name:/ at Public/});
  const work = card.getByRole("switch",{name:/ at Work/});
  const changes = () => page.evaluate(() => window.changes);
  for (const name of [/Public/, "Work"]) {
    const venue = card.getByRole("article",{name});
    const nested = venue.getByRole("article");
    assert.match(await nested.first().getAttribute("aria-label"), /fleet/i);
    assert.equal(await nested.last().getAttribute("aria-label"), "AAA");
  }
  assert.equal(await work.getAttribute("aria-checked"),"false");
  await pub.click();
  await card.getByText(/Keep one Fleet Venue on/).waitFor();
  await work.click();
  await card.getByText(/Make your fleet discoverable at Work/).waitFor();
  assert.deepEqual(await changes(),[]);
  await card.getByRole("button",{name:"Continue"}).click();
  assert.equal(await work.getAttribute("aria-checked"),"true");
  await pub.click();
  await card.locator("b").filter({hasText:"lose remote access"}).waitFor();
  await card.getByRole("button",{name:"Cancel"}).click();
  assert.equal((await changes()).length,1);
  await pub.click();
  await card.getByRole("button",{name:"Continue"}).click();
  assert.deepEqual((await changes())[1],["wss://work.example"]);
  assert.equal(await pub.getAttribute("aria-checked"),"false");
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.ownedFleet.is_owner = false;
    await app.setNetworkVenues("fleet", [app.venues[0].id]);
  });
  assert.ok(await work.isDisabled());
  assert.equal((await changes()).length,2);
  assert.deepEqual(errors,[]);
});

test("Network status separates active fleet protection from advertised capabilities", async t => {
  const {page, errors} = await desktopDemo(t);
  await page.getByRole("button", {name:"Settings",exact:true}).first().click();
  const settings = page.getByRole("region", {name:"Settings"});
  await settings.getByRole("button", {name:"Fleet",exact:true}).click();
  const summary = settings.locator("summary").filter({hasText:"Network status"});
  assert.equal(await summary.count(), 0);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const device = app.ownedFleet.members.find(m => !app.isMe(m.device)).device;
    app.ownedFleet = {...app.ownedFleet, link_protection:{[device]:"classical_dtls"},
      network_security:{owner_approval:true,recovery_owners:2,public_fallback:false,require_hybrid:false,
        peers:{[device]:{hybrid_capable:true,private_routes:null,membership_v2:true,last_match:null}}}};
  });
  await summary.click();
  const panel = summary.locator("..");
  await panel.locator("summary").filter({hasText:"Standard DTLS"}).click();
  assert.match(await panel.innerText(), /Hybrid TLS\s+Supported/);
  assert.match(await panel.innerText(), /Private routes\s+Unknown/);
  assert.deepEqual(errors, []);
});

test("Fleet Venues keeps multiple choices together and reconnects only on save", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.getByRole("button", {name:"Settings",exact:true}).first().click();
  const settings = page.getByRole("region", {name:"Settings"});
  await settings.getByRole("button", {name:"Fleet",exact:true}).click();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const mesh = app.ownedFleet.network_id;
    const pub = app.venues.find(v => v.builtin);
    app.venues = [pub, {id:"office",label:"Office",signaling:["wss://office.example"],stun:pub.stun,turn:[]}];
    app.networks = [{network_id:mesh,config_id:"test-fleet",label:"My fleet"}];
    app.networkConfigs = [{network_id:mesh,id:"test-fleet",signaling:{servers:pub.signaling}}];
    window.changes = [];
    app.updateNetworkServers = async (id, servers) => {
      window.changes.push({id, servers});
      if (window.changes.length === 1) return false;
      app.networkConfigs[0].signaling.servers = servers.signaling;
      return true;
    };
  });
  const summary = settings.locator("summary").filter({hasText:"Fleet Venues"});
  await summary.click();
  const venues = settings.locator(".servers.fleet");
  const pub = venues.getByRole("button", {name:/Public/});
  const office = venues.getByRole("button", {name:"Office"});
  const save = venues.getByRole("button", {name:"Save & reconnect"});
  await pub.click();
  assert.ok(await save.isDisabled());
  await venues.getByRole("button", {name:"Cancel",exact:true}).click();
  await office.click();
  assert.equal(await pub.getAttribute("aria-pressed"),"true");
  assert.equal(await office.getAttribute("aria-pressed"),"true");
  assert.equal(await page.evaluate(() => window.changes.length),0);
  const proceed = venues.getByRole("button", {name:"Continue"});
  await save.click();
  await venues.getByText(/Make your fleet discoverable/).waitFor();
  assert.equal(await page.evaluate(() => window.changes.length),0);
  await proceed.click();
  assert.match(await summary.innerText(), /Public/);
  assert.ok(await save.isEnabled());
  await save.click();
  await proceed.click();
  await summary.getByText("2 venues").waitFor();
  const calls = await page.evaluate(() => window.changes);
  assert.equal(calls.length,2);
  assert.equal(calls[1].id,"test-fleet");
  assert.deepEqual(calls[1].servers.signaling,["wss://myownmesh.com","wss://office.example"]);
  assert.equal(calls[1].servers.stun.length,1);
  await pub.click();
  await save.click();
  await venues.getByText(/Remove Public .* from the fleet/).waitFor();
  await venues.locator("b").filter({hasText:"lose remote access"}).waitFor();
  await venues.getByRole("button", {name:"Cancel",exact:true}).click();
  assert.equal(await page.evaluate(() => window.changes.length),2);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.ownedFleet.is_owner = false;
  });
  const locked = settings.getByRole("button", {name:"Fleet Venues locked"});
  await locked.waitFor();
  assert.equal(await venues.count(),0);
  await locked.locator(".arrow").hover();
  await locked.getByRole("tooltip", {name:"Owners only"}).waitFor();
  await locked.press("Enter");
  assert.equal(await venues.count(),0);
  assert.deepEqual(errors,[]);
});

test("Connection previews group KVMs with offline hosts and count only online endpoints", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.getByRole("button", {name:"Settings", exact:true}).first().click();
  const settings = page.getByRole("region", {name:"Settings"});
  await settings.getByRole("button", {name:"Fleet", exact:true}).click();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    app.catalog.nodes.find(n => n.id === "desk").online = false;
    app.ownedFleet.members.push(...[1,2,3,4].map(n => ({device:"away"+n,label:"Away "+n,role:"member"})));
  });
  const section = settings.locator(".connections");
  await settings.locator("summary").filter({hasText:"Connection type"}).click();
  await section.locator(".mode").filter({hasText:"Hub"}).click();
  const impact = section.locator(".impact");
  await impact.getByText("Impact on 4 online devices").waitFor();
  assert.equal(await section.locator(".band").count(), 3);
  const pair = section.locator(".paired .hub-device");
  assert.equal(await pair.count(),2);
  assert.match(await pair.first().innerText(), /^Desk PC/);
  assert.match(await pair.last().innerText(), /^KVM-Desk PC/);
  const offline = section.getByRole("button", {name:/Offline · 4/});
  assert.equal(await offline.getAttribute("aria-expanded"),"false");
  await offline.click();
  assert.equal(await section.locator(".hub-device").count(),9);
  assert.equal(await section.getByText("Not yet measured · 0 h observed", {exact:true}).count(),9);
  const computers = section.locator(".band").first().locator(".hub-device");
  await computers.first().getByRole("radio",{name:"Always"}).check();
  await computers.nth(1).getByRole("radio",{name:"Always"}).check();
  assert.equal(await computers.first().locator(".outcome").innerText().then(s => s.replace(/\s+/g," ")), "Will be: Hub");
  assert.match(await pair.last().locator(".outcome").innerText(), /Will be:\s+User/);
  assert.match(await impact.locator(".comparison").innerText(), /6 links[\s\S]*5 links/);
  await page.setViewportSize({width:390,height:844});
  const a = await pair.first().boundingBox(), b = await pair.last().boundingBox();
  assert.ok(a.x === b.x && b.y >= a.y + a.height);
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.catalog.nodes.find(n => n.id === "desk").online = true; });
  await impact.getByText("Impact on 5 online devices").waitFor();
  assert.equal(await pair.count(),0);
  assert.match(await impact.locator(".comparison").innerText(), /10 links[\s\S]*7 links/);
  await section.locator(".mode").filter({hasText:"Ring"}).click();
  await impact.getByText(/saves links starting at 6/).waitFor();
  assert.match(await impact.innerText(), /Each device connects to 4\s+others/);
  await section.getByText("Connections by device").click();
  await section.locator(".outcome strong").first().waitFor();
  assert.equal(await section.locator(".outcome strong").filter({hasText:"User"}).count(),9);
  assert.equal(await section.getByRole("radio").count(),0);
  assert.deepEqual(errors,[]);
});

test("Hub choices stay local until approval and re-open with the approved plan", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(7000);
  const settings = page.getByRole("region", {name:"Settings"});
  const openFleet = async () => {
    await page.getByRole("button", {name:"Settings", exact:true}).first().click();
    await settings.getByRole("button", {name:"Fleet", exact:true}).click();
    await settings.locator("summary").filter({hasText:"Connection type"}).click();
  };
  const ids = await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    app.serviceInfo = { running:true, installed:true };
    app.ownedFleet.network_id = "test-hubs";
    app.fleetMfaEnrolled = true;
    const self = app.ownedFleet.members.find(m => app.isMe(m.device));
    const rest = app.ownedFleet.members.filter(m => m !== self);
    app.ownedFleet.members = [self, ...rest];
    return app.ownedFleet.members.map(m => m.device);
  });
  await openFleet();
  await settings.locator(".mode").filter({hasText:"Hub"}).click();
  const cards = settings.locator(".hub-device");
  await cards.first().getByText("Hub", {exact:true}).waitFor();
  await cards.first().getByRole("radio", {name:"Never"}).check();
  assert.equal(await settings.locator(".hub-device.selected").count(),0);
  await cards.first().getByRole("radio", {name:"Auto"}).check();
  await cards.first().getByText("Hub", {exact:true}).waitFor();
  await cards.nth(1).getByRole("radio", {name:"Always"}).check();
  await cards.nth(2).getByRole("radio", {name:"Never"}).check();
  assert.equal(await settings.getByRole("button", {name:"Use recommended hubs"}).count(),0);
  await cards.first().getByText("Hub", {exact:true}).waitFor();
  assert.equal(await settings.locator(".hub-device.selected").count(), 2);
  const apply = settings.getByRole("button", {name:"Apply Hub"});
  const review = page.getByRole("dialog", {name:"Implications of this change"});
  const proceed = review.getByRole("button", {name:"Continue",exact:true});
  const approval = page.locator(".scrim").filter({has: page.getByPlaceholder("6-digit code or a recovery code")}).last();
  const saved = () => page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("allmystuff.hubs.v1.")));
  await apply.click();
  await review.getByText("Full Mesh → Hub").waitFor();
  // An Auto pick disappeared during review. Never sign a different list.
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.serviceInfo.running = false; });
  await review.waitFor({state:"hidden"});
  assert.equal(await settings.locator(".hub-device.selected").count(),1);
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.serviceInfo.running = true; });
  await cards.first().getByText("Hub", {exact:true}).waitFor();
  await apply.click();
  await review.getByText("Full Mesh → Hub").waitFor();
  assert.equal(await approval.count(),0);
  await review.getByRole("button", {name:"Cancel",exact:true}).click();
  assert.equal(await saved(),false);
  assert.equal(await settings.locator(".hub-device.selected").count(),2);
  await apply.click();
  await proceed.click();
  await approval.getByRole("button", {name:"Cancel",exact:true}).click();
  assert.equal(await saved(),false);
  await apply.click();
  await proceed.click();
  // The demo has no node. Simulate the next signed roster after the prompt.
  await approval.getByRole("textbox").fill("123456");
  await approval.getByRole("button", {name:"Confirm",exact:true}).click();
  await approval.waitFor({state:"detached"});
  assert.equal(await saved(),true);
  await page.evaluate(async ids => {
    const {app} = await import("/src/store.svelte.ts");
    app.ownedFleet.topology = {kind:"hubs", hubs:ids.slice(0,2), spoke_redundancy:2};
    app.settingsOpen = false;
  }, ids);
  await settings.waitFor({state:"detached"});
  await openFleet();
  assert.ok(await cards.first().getByRole("radio", {name:"Auto"}).isChecked());
  assert.ok(await cards.nth(1).getByRole("radio", {name:"Always"}).isChecked());
  assert.ok(await cards.nth(2).getByRole("radio", {name:"Never"}).isChecked());
  assert.equal(await settings.locator(".hub-device.selected").count(),2);
  assert.equal(await apply.count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await settings.locator(".content").evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.ownedFleet.is_owner = false; });
  const locked = settings.getByRole("button", {name:"Connection type locked"});
  await locked.focus();
  await locked.getByRole("tooltip", {name:"Owners only"}).waitFor();
  assert.equal(await cards.count(), 0);
  assert.equal(await settings.locator(".connections").count(), 0);
  assert.deepEqual(errors,[]);
});

test("Fleet settings keep the overview light and expose only the current role's actions", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.getByRole("button", {name:"Settings", exact:true}).first().click();
  const settings = page.getByRole("region", {name:"Settings"});
  await settings.getByRole("button", {name:"Fleet", exact:true}).click();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    app.ownedFleet.members.push({device:"office", label:"Office desktop", role:"member"});
  });
  const option = title => settings.locator("summary").filter({hasText:title});
  const roster = settings.locator(".fleet-members > summary").filter({hasText:"devices in your fleet"});
  await roster.waitFor();
  await settings.getByRole("heading", {name:"Access & security", exact:true}).waitFor();
  await settings.getByRole("heading", {name:"Connections", exact:true}).waitFor();
  await roster.getByText(/5 online/).waitFor();
  assert.match(await roster.innerText(), /1 offline/);
  const claiming = option("Device claiming");
  const initialSize = page.viewportSize();
  for (const width of [390, 320]) {
    await page.setViewportSize({width, height:844});
    await settings.locator("nav.sidebar").waitFor({state:"detached"});
    await claiming.getByText(/Connect Number/).waitFor();
    await claiming.getByText(/ready/).waitFor();
    const bounds = await claiming.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height < 844);
    assert.ok(await settings.locator("summary.row").evaluateAll(rows =>
      rows.every(row => row.scrollWidth <= row.clientWidth + 1)));
  }
  await page.setViewportSize(initialSize);
  assert.equal(await settings.locator("details[open]").count(), 0);
  assert.equal(await settings.locator(".claim-code-row").count(), 0);
  assert.equal(await settings.locator(".restricted").count(),0);
  await option("Device claiming").click();
  assert.equal(await settings.locator("#public-claiming").count(), 0);
  await settings.getByRole("textbox", {name:"Their Connect Number"}).waitFor();
  assert.equal(await settings.getByLabel("Remote claim ID").isVisible(),false);
  await settings.getByRole("button",{name:"More options"}).click();
  await settings.getByText("Use a remote claim ID").click();
  const id = settings.getByLabel("Remote claim ID");
  await id.fill("test-claim");
  await option("Device claiming").click();
  await option("Device claiming").click();
  assert.equal(await id.inputValue(), "test-claim");
  await option("Device claiming").click();
  await option("Fleet security").click();
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.fleetExternallyManaged = true;
    app.fleetMfaEnrolled = false;
  });
  await settings.getByRole("button", {name:"Open Fleet Authenticator in Security"}).waitFor();
  assert.equal(await settings.locator(".mfa-block").count(),0);
  await settings.getByRole("button", {name:"Reveal"}).click();
  await settings.locator("code.revealed").waitFor();
  await option("Fleet security").click();
  await settings.locator("code.revealed").waitFor({state:"detached"});
  await option("Connection type").click();
  await option("Fleet Venues").waitFor();
  await settings.locator(".connections .mode").first().waitFor();
  assert.equal(await settings.locator(".connections .mode").count(), 3);
  await settings.locator(".mode").filter({hasText:"Ring"}).click();
  await settings.getByRole("button", {name:"Apply Ring"}).click();
  await page.getByRole("dialog", {name:"Implications of this change"}).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", {name:"Implications of this change"}).waitFor({state:"hidden"});
  await settings.getByRole("button", {name:"Apply Ring"}).waitFor();
  await settings.locator(".connections .actions").getByText("Cancel").click();
  await settings.locator(".mode").filter({hasText:"Hub"}).click();
  assert.ok(await settings.getByRole("button", {name:"Apply Hub"}).isDisabled());
  const devices = settings.locator(".hub-device");
  const first = devices.first();
  const total = await page.evaluate(async () => (await import("/src/store.svelte.ts")).app.ownedFleet.members.length);
  const offlineHubs = settings.locator(".connections").getByRole("button", {name:/Offline · 1$/});
  assert.equal(await offlineHubs.getAttribute("aria-expanded"), "false");
  assert.equal(await devices.count(), total - 1);
  await offlineHubs.click();
  assert.equal(await offlineHubs.getAttribute("aria-expanded"), "true");
  assert.equal(await devices.count(), total);
  assert.equal(await first.getByRole("radio").count(), 3);
  assert.ok(await first.getByRole("radio", {name:"Auto"}).isChecked());
  await first.getByRole("radio", {name:"Always"}).check();
  assert.ok(await settings.getByRole("button", {name:"Apply Hub"}).isEnabled());
  await devices.nth(1).getByRole("radio", {name:"Never"}).check();
  assert.equal(await settings.locator(".hub-device.selected").count(), 1);
  assert.equal(await settings.getByRole("button", {name:"Use recommended hubs"}).count(),0);
  assert.ok(await first.getByRole("radio", {name:"Always"}).isChecked());
  assert.ok(await devices.nth(1).getByRole("radio", {name:"Never"}).isChecked());
  await option("Connection type").click();
  await option("Unsaved").waitFor();
  await option("Connection type").click();
  await settings.locator(".connections .actions").getByText("Cancel").click();
  await settings.locator(".mode").filter({hasText:"Hub"}).click();
  assert.ok(await first.getByRole("radio", {name:"Auto"}).isChecked());
  assert.ok(await devices.nth(1).getByRole("radio", {name:"Auto"}).isChecked());
  await settings.locator(".connections .actions").getByText("Cancel").click();
  await option("Connection type").click();
  await roster.click();
  const search = settings.getByLabel("Find a device");
  await search.fill("office");
  assert.equal(await settings.locator(".members li").count(), 1);
  await settings.getByText("Manage", {exact:true}).click();
  await settings.getByText("Make owner", {exact:true}).waitFor();
  await settings.getByText("Make manager", {exact:true}).waitFor();
  await settings.getByText("Remove", {exact:true}).waitFor();
  await search.fill("");
  const kvm = settings.locator(".members li").filter({hasText:"KVM-Desk PC"});
  await kvm.getByText("Manage", {exact:true}).click();
  await kvm.getByText("Remove", {exact:true}).waitFor();
  assert.equal(await kvm.locator(".role-actions button").count(), 1);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet.supports_limited=true;
  });
  await kvm.getByText("Make Limited",{exact:true}).waitFor();
  const limited=await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const member=app.ownedFleet.members.find(m=>app.isKvm(app.machineByAnyId(m.device)));
    member.role="limited";
    const choices=app.shareFleetOptions();
    const choice=choices.find(c=>c.key.startsWith("limited:"));
    app.openShareFlow(app.localId,choice.nodeId);
    const ready=app.shareSourceReady(app.shareFlowSender,app.shareFlowReceiver);
    const receiver=app.shareFlowReceiver;
    app.closeShareFlow();
    return [app.canReceiveShare(member.device),choices.filter(c=>c.key.startsWith("limited:")).map(c=>c.devices),ready,receiver===choice.nodeId];
  });
  assert.deepEqual(limited,[true,[1],true,true]);
  await kvm.getByText("Share with device",{exact:true}).waitFor();
  await kvm.getByText("Make member",{exact:true}).waitFor();
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet.members.find(m=>m.role==="limited").role="member";
    delete app.ownedFleet.supports_limited;
  });
  await search.fill("office");
  const changeRole = role => page.evaluate(async role => {
    const {app} = await import("/src/store.svelte.ts");
    app.ownedFleet.is_owner = false;
    app.ownedFleet.members.find(m => app.isMe(m.device)).role = role;
  }, role);
  await changeRole("controller");
  await settings.getByText("Manage", {exact:true}).click();
  await settings.getByText("Make manager", {exact:true}).waitFor();
  assert.equal(await settings.getByText("Make owner", {exact:true}).count(), 0);
  assert.equal(await settings.locator("#fleet-owner-name,.hub-device input").count(), 0);
  await option("External managers").waitFor();
  assert.equal(await settings.locator(".restricted").count(),2);
  const locked = title => settings.getByRole("button", {name:title + " locked"});
  for (const title of ["Fleet Venues","Connection type"]) {
    await locked(title).focus();
    await locked(title).getByRole("tooltip", {name:"Owners only"}).waitFor();
  }
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.ownedFleet.members.find(m => m.device === "office").role = "controller";
  });
  await settings.getByText("Make member", {exact:true}).waitFor();
  await settings.getByText("Remove", {exact:true}).waitFor();
  await option("Fleet security").click();
  await settings.getByRole("button", {name:"Reveal"}).click();
  await settings.locator("code.revealed").waitFor();
  await changeRole("member");
  await settings.locator(".manage").waitFor({state:"detached"});
  assert.equal(await settings.locator(".restricted").count(),5);
  assert.equal(await settings.locator(".restricted .preview").count(),0);
  assert.equal(await settings.locator(".key-block,.mfa-block,.connections,.discovery").count(),0);
  for (const title of ["Device claiming","External managers","Fleet security"]) {
    const row = locked(title);
    await row.locator(".arrow").hover();
    await row.getByRole("tooltip", {name:"Owners and managers"}).waitFor();
    assert.ok(await row.isDisabled());
  }
  await changeRole("controller");
  await option("Fleet security").waitFor();
  assert.equal(await settings.locator("code.revealed").count(),0);
  assert.equal(await settings.locator(".options details[open]").count(),0);
  await changeRole("member");
  await page.setViewportSize({width:390,height:844});
  // The Settings panel switches out of its two-column layout in ResizeObserver.
  await settings.locator("nav.sidebar").waitFor({state:"detached"});
  assert.ok(await settings.locator(".content").evaluate(el => el.scrollWidth <= el.clientWidth));
  await settings.getByRole("button", {name:"Add device", exact:true}).click();
  const picker = page.getByRole("dialog", {name:"Add device"});
  await picker.getByText(/Use an owner or manager/).waitFor();
  assert.equal(await picker.locator("button.choice:disabled").count(), 2);
  assert.deepEqual(errors, []);
});

test("Device directory keeps live offers, saved devices, approvals and offline cleanup distinct", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    for (const id of ["Studio A","Studio B","Studio C","Studio D","Elsewhere"]) {
      app.catalog.nodes.push({id, label:id, kind:"machine", app:true, online:false,
        relationship:{kind:"unclaimed"}, networks:["Production"]});
    }
    app.browserPendingFleet = [{id:"Studio D", name:"Studio D"}];
  });
  await page.getByRole("button", {name:"Settings", exact:true}).first().click();
  const settings = page.getByRole("region", {name:"Settings", exact:true});
  await settings.getByRole("button", {name:"Devices", exact:true}).click();
  const directory = settings.getByRole("region", {name:"Device directory"});
  const button = name => directory.getByRole("button", {name, exact:typeof name === "string"});
  const search = directory.getByRole("searchbox");
  await button("Review Spare NUC").waitFor();
  await button(/^Waiting for approval/).click();
  assert.equal(await button(/^Studio D/).count(),0);
  await button(/^Waiting for approval/).click();
  await button(/^Studio D/).click();
  assert.equal(await button(/^Save Studio D|^Forget/).count(),0);
  await button(/^Connections/).click();
  await directory.getByText("Studio D", {exact:true}).waitFor();
  await button("1 pending").click();
  assert.equal(await directory.getByRole("article").count(),1);
  await button("Show all").click();
  await button(/^Discovered/).click();
  await search.fill("Production");
  await button("Save Elsewhere").click();
  await button(/^Saved/).click();
  await button(/^Elsewhere/).click();
  await button("Remove from saved").waitFor();
  assert.equal(await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    return app.isFleetMember("Elsewhere") || app.catalog.nodes.find(n => n.id === "Elsewhere").relationship.kind !== "unclaimed";
  }), false);
  await button("Remove from saved").click();
  await directory.getByText("No matching devices.").waitFor();
  await search.clear();
  await directory.getByText("No saved devices yet.").waitFor();
  await button(/^Discovered/).click();
  await search.fill("Studio");
  await button("Forget offline (3)").click();
  // The list can change while the confirmation is open.
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.catalog.nodes.find(n => n.id === "Studio A").online = true;
    app.browserPendingFleet = [...app.browserPendingFleet, {id:"Studio B"}];
  });
  await button("Forget offline").click();
  await button(/^Studio C/).waitFor({state:"detached"});
  await search.clear();
  await button("Show all").click();
  for (const name of ["Studio A","Studio B","Studio D","Elsewhere"]) {
    await directory.getByText(name, {exact:true}).waitFor();
  }
  await button(/^\d+ offline/).click();
  assert.equal(await button("Review Spare NUC").count(),0);
  await button(/^\d+ online/).click();
  assert.equal(await button(/^Studio B/).count(),0);
  await button("Show all").click();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:760});
    await settings.locator("nav.sidebar").waitFor({state:"detached"});
    await button(/^Desk PC/).click();
    await button("View in Devices").waitFor();
    assert.ok(await directory.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await button(/^Desk PC/).click();
  }
  await button("Review Spare NUC").click();
  await page.getByText("A device is ready to claim", {exact:true}).waitFor();
  assert.equal(await page.locator(".who-name").innerText(), "Spare NUC");
  assert.deepEqual(errors, []);
});

test("Home highlights live claim offers and puts them above the regular Add device choices", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  const add = page.getByRole("button", {name:"Add device", exact:true}).first();
  const dot = add.locator(".claim-dot");
  const picker = page.getByRole("dialog", {name:"Add device", exact:true});
  const offers = picker.getByRole("region", {name:/Ready to claim/});
  const phone = picker.getByRole("button", {name:/Phone or tablet/});
  const other = picker.getByRole("button", {name:/Other device/});
  const setOffers = ids => page.evaluate(async ids => {
    const { app } = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    for (const node of app.catalog.nodes) node.claimable = ids.includes(node.id);
  }, ids);
  await setOffers([]);
  assert.equal(await dot.count(), 0);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await setOffers(["nuc","kvm-pro"]);
  await dot.waitFor();
  assert.equal(await add.evaluate(el => getComputedStyle(el,"::before").animationDuration), "4.5s");
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await add.evaluate(el => getComputedStyle(el,"::before").animationName), "none");
  await add.click();
  await offers.waitFor();
  const box = await offers.boundingBox();
  assert.ok(box.y + box.height <= (await phone.boundingBox()).y);
  assert.ok((await phone.boundingBox()).y < (await other.boundingBox()).y);
  await setOffers([]);
  await offers.waitFor({state:"detached"});
  assert.equal(await dot.count(), 0);
  await phone.waitFor();
  await other.waitFor();
  await page.setViewportSize({width:375,height:720});
  await setOffers(["nuc","kvm-pro"]);
  await offers.waitFor();
  assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await offers.getByRole("button", {name:/Spare NUC.*Review/}).click();
  await picker.waitFor({state:"hidden"});
  await page.getByText("A device is ready to claim", {exact:true}).waitFor();
  assert.equal(await page.locator(".who-name").innerText(), "Spare NUC");
  assert.deepEqual(errors, []);
});

test("claiming checks managed fleets only when reviewing a device or private ID", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    app.backendConnected = true;
    const home = {name:"Studio", peer:app.localId, fleet:"home"};
    const contact = {name:"Workshop", peer:"signer", fleet:"workshop"};
    window.claimTasks = [];
    registerBrowserBackend({
      fleet_management: ({input}) => {
        if (input.kind !== "manage") return {grants:[],destinations:[]};
        window.claimTasks.push(input.task);
        if (input.task.op === "browse") return {home,destinations:[{id:"link",contact}]};
        if (input.task.op === "claim_options") return {home:contact,available:["nuc"],destinations:[]};
        if (input.task.op === "claim_by_id") throw Error("Test signer unavailable");
        throw Error("Unexpected claim operation");
      }
    });
    app.openTask("networking");
  });
  const tasks = () => page.evaluate(() => window.claimTasks);
  const form = page.locator(".content.networking .claim-direction");
  const picker = page.getByRole("combobox",{name:"Add device to"});
  const button = name => form.getByRole("button",{name,exact:true});
  await button("Scan QR code").waitFor();
  await form.getByLabel("Their Connect Number").fill("012345678");
  assert.equal(await picker.count(),0);
  await button("More options").click();
  await button("Use a remote claim ID").click();
  const id = form.getByLabel("Remote claim ID");
  await id.fill("test-claim");
  assert.deepEqual(await tasks(),[]);
  await button("Review").click();
  await picker.selectOption({index:1});
  const claim = button("Claim into Workshop’s fleet");
  await claim.waitFor();
  assert.ok((await tasks()).every(task => !("code" in task)));
  await claim.click();
  await form.getByRole("alert").filter({hasText:"Test signer unavailable"}).waitFor();
  assert.deepEqual((await tasks()).filter(task=>task.code),[
    {op:"claim_by_id",code:"test-claim",destination:"workshop"}
  ]);
  // A failed handoff retains the selected destination. Editing starts a new review.
  assert.ok(await claim.isEnabled());
  await id.fill("new-device");
  assert.equal(await picker.count(),0);
  await button("Review").click();
  await picker.waitFor();
  assert.equal(await picker.inputValue(),"");
  await button("Cancel").click();
  assert.equal(await picker.count(),0);
  await page.getByRole("region",{name:"Settings",exact:true}).getByRole("button",{name:"Back",exact:true}).click();

  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    window.claimTasks = [];
    app.openClaim();
  });
  const sheet = page.getByRole("dialog",{name:"Devices ready to claim"});
  const review = sheet.getByRole("button",{name:"Review"}).first();
  await review.waitFor();
  assert.deepEqual(await tasks(),[]);
  await review.click();
  await picker.waitFor();
  assert.equal(await sheet.locator(".who-name").count(),1);
  await sheet.getByRole("button",{name:"Back"}).click();
  await review.waitFor();
  assert.equal(await picker.count(),0);
  assert.deepEqual(errors,[]);
});

test("Add device waits for an offer on desktop and reviews only the selected device", async t => {
  const { page, errors } = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.getByRole("button", {name:"Add device", exact:true}).first().waitFor();
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    const { LOCAL_CLAIM_NETWORK_ID } = await import("/src/types.ts");
    // Simulate a connected node with no current offers, as on a quiet LAN.
    app.backendConnected = true;
    app.networks = [{ network_id:LOCAL_CLAIM_NETWORK_ID, config_id:"local" }];
    for (const device of app.catalog.nodes) device.claimable = false;
  });
  await page.getByRole("button", {name:"Add device", exact:true}).first().click();
  await page.getByRole("button", {name:/Other device/}).click();
  const guide = page.getByRole("dialog", {name:"Link another computer"});
  await guide.getByText("Looking for devices to claim").waitFor();
  await guide.getByText("Local network").waitFor();
  // The waiting dots used to wrap vertically when the animation narrowed their box.
  await page.emulateMedia({reducedMotion:"no-preference"});
  const dots = guide.locator(".discovery .dots");
  const phases = await dots.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.pause();
    return [0.1, 0.5, 0.9].map(fraction => {
      animation.currentTime = fraction * animation.effect.getTiming().duration;
      const {x,y,width,height} = el.getBoundingClientRect();
      return {box:[x,y,width,height], clip:getComputedStyle(el).clipPath};
    });
  });
  assert.deepEqual(phases[0].box, phases[1].box);
  assert.deepEqual(phases[0].box, phases[2].box);
  assert.equal(new Set(phases.map(p => p.clip)).size, 3);
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await dots.evaluate(el => getComputedStyle(el).clipPath), "none");
  assert.equal(await page.locator("#fleet-owner-name").count(), 0);
  await guide.getByRole("textbox", {name:"Their Connect Number"}).waitFor();
  assert.equal(await guide.getByLabel("Remote claim ID").isVisible(),false);
  await guide.getByRole("button",{name:"More options"}).click();
  await guide.getByText("Use a remote claim ID").click();
  await guide.getByRole("textbox", {name:"Remote claim ID"}).waitFor();
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    for (const device of app.catalog.nodes) {
      if (device.id === "nuc" || device.id === "kvm-pro") device.claimable = true;
    }
  });
  await guide.getByRole("button", {name:/Spare NUC.*Review/}).click();
  await page.getByText("A device is ready to claim", {exact:true}).waitFor();
  assert.equal(await page.locator(".who-name").innerText(), "Spare NUC");
  assert.deepEqual(errors, []);
});

test("Unread Chat updates its badge and notification history without adding a Needs attention status", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  const bell = page.locator(".bell");
  const yellow = bell.locator(".attention");
  const statuses = page.getByRole("group", {name:"Needs attention"});
  await yellow.waitFor();
  await bell.click();
  await statuses.getByRole("button", {name:"Mark all seen"}).click();
  await yellow.waitFor({state:"detached"});
  const count = await statuses.locator(".badge").innerText();
  await page.evaluate(async () => {
    const {inbox} = await import("/src/chat.svelte.ts");
    const {notifications} = await import("/src/notifications.svelte.ts");
    const {historyItem} = await import("/src/notifications.ts");
    const thread = inbox.threads[0].key;
    const item = historyItem({kind:"chat", id:"demo", thread, sender:"Alex", text:"Hello"}, 1, Date.now(), true);
    inbox.unread = {[thread]:1};
    notifications.log = {...notifications.log, recent:[item], rows:[item], unread:1, total:1};
  });
  await bell.locator(".unread").waitFor();
  await page.getByRole("region", {name:"Recent notifications"}).getByText("Hello", {exact:true}).waitFor();
  assert.equal(await page.locator('[data-app="rooms"] b').first().innerText(), "1");
  assert.equal(await statuses.locator(".badge").innerText(), count);
  assert.equal(await yellow.count(), 0);
  assert.deepEqual(errors, []);
});

test("Home menus apply to the clicked app, shortcut, group or widget", async t => {
  const {page,errors} = await desktopDemo(t);
  page.setDefaultTimeout(6500);
  const menu = page.locator(".home-actions-menu[open]");
  const action = name => menu.getByRole("menuitem", {name,exact:true});
  const right = async (target,name) => {
    await target.click({button:"right"});
    await menu.waitFor();
    const box = await menu.boundingBox();
    const {width,height} = page.viewportSize();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
    if(process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/"+name+".png"});
  };
  const dock = page.locator(".dock");
  const chat = dock.locator('[data-app="rooms"]');
  await right(chat, "shortcut-menu");
  await page.mouse.click(20,140);
  await menu.waitFor({state:"hidden"});
  await right(chat, "shortcut-menu");
  await action("Replace shortcut").click();
  await page.getByRole("dialog",{name:"Choose quick launch app"}).waitFor();
  await page.keyboard.press("Escape");
  await chat.focus();
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("Escape");
  assert.ok(await chat.evaluate(el => document.activeElement === el));
  await page.keyboard.press("Shift+F10");
  await action("Move in Quick launch").focus();
  await page.keyboard.press("ArrowRight");
  await action("1 · Settings").click();
  await dock.locator("button:first-child[data-app=rooms]").waitFor();
  const devices = page.locator(".grid .tile[data-app=devices]");
  await right(devices, "app-menu");
  await action("Remove from Home").click();
  await page.getByRole("dialog",{name:/Remove .*Devices/}).getByRole("button",{name:"Cancel"}).click();
  await right(devices, "app-menu");
  await action("Pin to Quick launch").click();
  await action("2 · Support").click();
  const pinned = dock.locator("[data-app=devices]");
  await right(pinned, "pinned-menu");
  await action("Remove from Quick launch").click();
  await devices.waitFor();
  await right(devices, "app-empty-slot");
  await action("Pin to Quick launch").click();
  await pinned.waitFor();
  await right(page.getByRole("button",{name:"Tools group",exact:true}),"group-menu");
  await action("Open group").click();
  const inside = page.locator("dialog[open] .inside .tile").first();
  await right(inside, "inside-menu");
  await action("Move to Home").waitFor();
  await page.keyboard.press("Escape");
  await inside.waitFor();
  await page.getByRole("button",{name:"Close group"}).click();
  const widget = page.locator(".grid:not([inert]) .widget").first();
  const id = await widget.getAttribute("data-home-widget");
  const same = page.locator('[data-home-widget="'+id+'"]');
  await right(widget,"widget-menu");
  await action("Move widget").click();
  await page.locator(".spot").first().waitFor();
  await page.keyboard.press("Escape");
  await right(same,"widget-menu");
  await action("Make larger").click();
  await page.locator('[data-home-widget="'+id+'"][data-size=large]').waitFor();
  await right(same,"widget-large-menu");
  await action("Edit widget").click();
  await page.getByRole("dialog",{name:"Edit widget"}).waitFor();
  await page.keyboard.press("Escape");
  await right(same,"widget-remove-menu");
  await action("Remove widget").click();
  await same.waitFor({state:"detached"});
  await page.setViewportSize({width:340,height:500});
  await right(chat, "shortcut-narrow");
  await action("Share shortcut").click();
  await page.getByRole("dialog").getByText("Built into AllMyStuff").waitFor();
  assert.deepEqual(errors, []);
});

test("Visibility follows a direct-only fleet across Sharing list, inline and map views", async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(7000);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.networks=[{network_id:"other",config_id:"other",label:"Studio"}];
    Object.assign(app.catalog.nodes.find(n=>n.id==="nuc"),{app:true,claimable:false,online:true,
      networks:["Studio"],networkIds:["ams-direct-demo"]});
    app.direct={...app.direct,links:[{
      id:"friend",number:"123456789",
      local:{anchor:app.localId,fleet:true,name:"Us",devices:[{key:app.localId,label:"Home"}]},
      remote:{anchor:"nuc",fleet:true,name:"Riley",devices:[{key:"nuc",label:"Studio PC"}]},
    }]};
    app.openTask("sharing");
  });
  const visibility=page.getByRole("button",{name:"Manage Visibility with Riley"});
  await visibility.click();
  await page.getByText("Visibility · Direct connection",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Disconnect",exact:true}).click();
  await page.getByRole("button",{name:"Confirm disconnect",exact:true}).waitFor();
  await page.locator("#ams-inline-sharing .panel").getByRole("button",{name:"Done",exact:true}).click();
  await page.locator(".share-map .direct-visibility").waitFor();
  await page.getByRole("group",{name:"Sharing view"}).getByText("Map").click();
  await visibility.waitFor();
  const setNetworks=async ids=>page.evaluate(async ids=>{
    const {app}=await import("/src/store.svelte.ts");
    const node=app.catalog.nodes.find(n=>n.id==="nuc");
    node.networkIds=ids;
  },ids);
  await setNetworks(["other","ams-direct-demo"]);
  await visibility.waitFor({state:"detached"});
  await setNetworks(["ams-direct-demo"]);
  await visibility.waitFor();
  assert.deepEqual(errors,[]);
});

test("A queued bell refresh cannot supersede an explicit history read", async t => {
  const {page,errors}=await desktopDemo(t);
  const log=await page.evaluate(async()=>{
    const {notifications:n}=await import("/src/notifications.svelte.ts");
    const {historyItem}=await import("/src/notifications.ts");
    await n.useDevice("bell-refresh");
    const original=window.setTimeout;
    let refresh;
    try {
      // Run the burst timer in the gap between issuing an IndexedDB read
      // and receiving its result, as can happen under load.
      window.setTimeout=(fn,ms,...args)=>{
        if(ms!==35) return original(fn,ms,...args);
        refresh=()=>fn(...args);
        return 0;
      };
      const event={kind:"chat",id:"one",thread:"room",sender:"Casey",text:"Example"};
      await n.change({action:"add",item:historyItem(event,41,Date.now(),true)});
      const read=n.page(0);
      refresh();
      await read;
      return n.log.rows.map(r=>r.id);
    } finally { window.setTimeout=original; }
  });
  assert.deepEqual(log,[41]);
  assert.deepEqual(errors,[]);
});

test("Fleet bell mirrors read and clear across local IDs and opens Updates from attention", async t => {
  const {page, errors}=await desktopDemo(t);
  page.setDefaultTimeout(6000);
  const result=await page.evaluate(async()=>{
    const {notifications:n}=await import("/src/notifications.svelte.ts");
    const {app}=await import("/src/store.svelte.ts");
    const {noticeKey}=await import("/src/fleet-alerts.ts");
    const {historyItem}=await import("/src/notifications.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    const sent=[];
    registerBrowserBackend({app_bundle_send:m=>sent.push(m)});
    await n.useDevice("alert-test");
    n.fleet.bind("a","family",["a","b"],["a","b"]);
    const row=(id,message)=>{
      const event={kind:"chat",id:message,thread:"room",sender:"Casey",text:"Local only"};
      return {...historyItem(event,id,Date.now(),true),syncScope:"family",syncKey:noticeKey("family",event)};
    };
    const a=row(41,"a"), b=row(42,"b");
    const receive=(item,action)=>window.dispatchEvent(new CustomEvent("ams-app-bundle",{
      detail:{scope:"family",peer:"b",packet:{alerts:1,receipts:[[item.syncKey,action,Date.now()]]}}
    }));
    await n.change({action:"add",item:a});
    await n.change({action:"add",item:b});
    receive(b,"read");
    await n.page(0);
    const read=n.log.rows.map(r=>[r.id,r.read]);
    await n.change({action:"clearRead"});
    await n.page(0);
    const survivors=n.log.rows.map(r=>r.id);
    receive(a,"clear");
    await n.page(0);
    const remaining=n.log.total;
    app.updateInfo={current_version:"0.6.16"};
    app.latestRelease="0.6.17";
    return {read,survivors,remaining,cleared:sent.some(m=>m.packet.receipts?.some(r=>r[0]===b.syncKey && r[1]==="clear"))};
  });
  assert.deepEqual(result,{read:[[42,1],[41,0]],survivors:[41],remaining:0,cleared:true});
  await page.locator(".bell").click();
  await page.getByRole("group",{name:"Needs attention"}).getByText("AllMyStuff update available").first().click();
  await page.waitForFunction(async()=> (await import("/src/store.svelte.ts")).app.settingsTab==="updates");
  assert.deepEqual(errors,[]);
});

test("Needs attention clears completed local and fleet updates while the bell stays open", async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    registerBrowserBackend({app_bundle_send:()=>{}});
    for (const node of app.catalog.nodes) node.claimable=false;
    const desk=app.catalog.nodes.find(n=>n.id==="desk");
    Object.assign(desk,{online:true,version:"0.6.19"});
    app.ownedFleet={name:"Home",network_id:"home",members:[{device:app.localId},{device:desk.id}]};
    app.updateInfo={current_version:"0.6.19",staged_version:"0.6.20"};
    app.latestRelease="0.6.20";
    app.updateApplied="0.6.20";
  });
  const bell=page.locator(".bell");
  await bell.click();
  const statuses=page.getByRole("group",{name:"Needs attention"});
  const restart=statuses.getByText("Restart AllMyStuff to update");
  await restart.waitFor();
  await statuses.getByRole("button",{name:"Mark all seen"}).click();
  await page.evaluate(async()=>{
    const {notifications}=await import("/src/notifications.svelte.ts");
    const {updateToken}=await import("/src/fleet-alerts.ts");
    notifications.fleet.receive({scope:"home",peer:"desk",packet:{
      alerts:1,digest:"",reply:true,rows:[[updateToken("desk","0.6.20"),"update"]]
    }});
  });
  const remote=statuses.locator(".row").filter({hasText:"Desk PC"}).filter({hasText:"AllMyStuff update available"});
  await remote.waitFor();
  await bell.locator(".attention").waitFor();
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.catalog.nodes.find(n=>n.id==="desk").version="0.6.20";
  });
  await remote.waitFor({state:"detached"});
  await bell.locator(".attention").waitFor({state:"detached"});
  assert.ok(await restart.isVisible());
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.updateInfo.current_version="0.6.20";
  });
  await restart.waitFor({state:"detached"});
  assert.equal(await statuses.getByText(/Review in Updates/).count(),0);
  await page.evaluate(async()=>{
    (await import("/src/store.svelte.ts")).app.latestRelease="0.6.21";
  });
  await statuses.getByText("0.6.21 · Review in Updates").waitFor();
  await bell.locator(".attention").waitFor();
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    await app.applyUpdateChecked({outcome:"up_to_date",current:"0.6.20",latest:"0.6.20"});
  });
  await bell.locator(".attention").waitFor({state:"detached"});
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.browserUpdate={id:"0.6.20+1234567890abcdef",version:"0.6.20"};
  });
  await statuses.getByText("0.6.20 · Review in Updates").waitFor();
  await bell.locator(".attention").waitFor();
  assert.deepEqual(errors,[]);
});

test("Devices shows versioned updates and separates mesh edits from switches", async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    app.updateInfo={current_version:"0.6.16"};
    app.latestRelease="0.6.16";
    window.operations=[];
    let rows=[];
    registerBrowserBackend({device_meshes:({key,enabled,edit})=>{
      if (key) window.operations.push([edit??"toggle",key,enabled??null]);
      if (edit==="add") rows=[{key,label:key,on:false}];
      if (edit==="delete") rows=[];
      if (enabled!==undefined) rows[0].on=enabled;
      return rows;
    }});
    app.openTask("devices");
  });
  const card=page.locator(".node").filter({has:page.locator('[data-tip="Check for updates · 0.6.16"]')}).first();
  await card.waitFor();
  await page.evaluate(async()=>{(await import("/src/store.svelte.ts")).app.latestRelease="0.6.17"});
  await page.locator('.available[data-tip="Update available · 0.6.16 → 0.6.17"]').first().waitFor();
  await page.locator(".node").filter({has:page.locator(".available")}).first().locator('[data-tip="Meshes"]').click();
  const menu=page.locator(".mesh-popup");
  await menu.getByText(/Add mesh/).click();
  await menu.getByLabel("Public mesh name").fill("table");
  await menu.getByRole("button",{name:"Add mesh",exact:true}).click();
  await menu.getByRole("switch",{name:"Enable table"}).click();
  await menu.getByRole("switch",{name:"Disable table"}).waitFor();
  await menu.getByRole("button",{name:"Delete table from fleet"}).click();
  await menu.getByRole("button",{name:"Delete from fleet",exact:true}).click();
  await menu.getByText("No optional meshes saved on this device.").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.operations),[["add","table",null],["toggle","table",true],["delete","table",null]]);
  assert.deepEqual(errors,[]);
});

test("Seen statuses remain actionable and do not change notification history", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  const bell = page.locator(".bell");
  const yellow = bell.locator(".attention");
  const statuses = page.getByRole("group", {name:"Needs attention"});
  const allSeen = statuses.getByRole("button", {name:"Mark all seen"});
  await yellow.waitFor();
  await bell.click();
  const rows = statuses.locator(".row");
  const total = await rows.count();
  assert.ok(total >= 2);
  await rows.first().locator(".mark").click();
  await yellow.waitFor();
  await page.evaluate(async()=>{
    const {notifications} = await import("/src/notifications.svelte.ts");
    notifications.log = {...notifications.log, unread: 1};
  });
  const unread = bell.locator(".unread");
  await unread.waitFor();
  const a = await yellow.boundingBox(), b = await unread.boundingBox();
  assert.ok(a.x < b.x && a.y < b.y, "The dots follow the upper-right curve");
  assert.ok(Math.hypot(b.x-a.x, b.y-a.y) > a.width, "The dots stay separate");
  await allSeen.click();
  await yellow.waitFor({state:"detached"});
  await unread.waitFor();
  const single = await unread.boundingBox();
  assert.ok(single.x > a.x && single.x < b.x && single.y > a.y && single.y < b.y);
  assert.equal(await rows.count(), total);
  assert.equal(await statuses.getByText("✓ Seen").count(),total);
  if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/seen.png"});
  await page.reload();
  await bell.click();
  await statuses.getByText("✓ Seen").first().waitFor();
  assert.equal(await yellow.count(),0);
  await page.getByRole("button", {name:"View all notifications"}).click();
  const first = rows.first();
  await first.locator(".mark").click();
  await yellow.waitFor();
  await allSeen.click();
  await yellow.waitFor({state:"detached"});
  await page.evaluate(async()=>{
    const {app} = await import("/src/store.svelte.ts");
    app.catalog.nodes.find(n=>n.id==="nuc").claimable=false;
  });
  await page.waitForFunction(()=> !document.querySelector(".attention")?.innerText.includes("Spare NUC"));
  await page.evaluate(async()=>{
    const {app} = await import("/src/store.svelte.ts");
    app.catalog.nodes.find(n=>n.id==="nuc").claimable=true;
  });
  await yellow.waitFor();
  await statuses.locator(".row").filter({hasText:"Spare NUC"}).locator(".open").click();
  await page.getByRole("dialog", {name:"Devices ready to claim"}).waitFor();
  assert.deepEqual(errors, []);
});

test("Mobile console buttons work during steering, simultaneous holds and scrolling", async t => {
  const {page, errors} = await desktopDemo(t, {
    hasTouch:true, isMobile:true, userAgent:"iPhone", viewport:{width:430,height:860},
  });
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    const { setBrowserRouteTransport } = await import("/src/tauri.ts");
    window.actions = [];
    // Only the wire is simulated. Feed one frame to the real console and
    // observe what it sends in response to concurrent touchscreen contacts.
    setBrowserRouteTransport({
      hasVideoTrack:()=>true, feedback(){}, refresh(){}, tune(){}, disconnect(){},
      watchStatus:()=>()=>{},
      watchVideo(_, receive) {
        const frame = requestAnimationFrame(() => receive({
          kind:"raw", width:640, height:480, data:new Uint8Array(640*480*4)
        }));
        return () => cancelAnimationFrame(frame);
      },
      input:(_, action) => window.actions.push(action),
    });
    app.consoleNodeId = "desk";
    app.consoleInput = app.consoleVideoInputs("desk").find(c=>c.media==="display").id;
    app.consoleVideoLive = "test-display";
    app.consoleControlLive = "test-input";
    app.consoleControl = true;
  });
  const left = page.getByRole("button", {name:"Left click", exact:true});
  const right = page.getByRole("button", {name:"Right click", exact:true});
  await left.waitFor();
  const center = async (button,id) => {
    const b = await button.boundingBox();
    return {id, x:b.x+b.width/2, y:b.y+b.height/2};
  };
  const l = await center(left,2), r = await center(right,3);
  const client = await page.context().newCDPSession(page);
  const touch = (type,...touchPoints) => client.send("Input.dispatchTouchEvent", {type,touchPoints});
  const finger = (x,y=380) => ({id:1,x,y});
  const pressed = () => page.evaluate(() => window.actions
    .filter(a=>a.kind==="mouse_button").map(a=>[a.button,a.down]));
  await touch("touchStart",finger(120));
  await touch("touchMove",finger(160));
  await touch("touchStart",finger(160),l);
  await touch("touchMove",finger(185),l);
  await touch("touchStart",finger(185),l,r);
  assert.deepEqual(await pressed(),[[0,true],[2,true]]);
  assert.equal(await page.locator(".pad .held").count(),2);
  await touch("touchMove",finger(200),l,r);
  await touch("touchEnd");
  const clicks=await pressed();
  assert.equal(clicks.length,4);
  assert.deepEqual(clicks.slice(2).sort(),[[0,false],[2,false]]);
  assert.ok(await page.evaluate(() => {
    const start = window.actions.findIndex(a => a.kind==="mouse_button");
    return window.actions.slice(start+1).some(a=>a.kind==="mouse_move" && a.x>window.actions[start-1].x);
  }));
  await page.evaluate(()=>window.actions=[]);
  await touch("touchStart",r);
  const pair = y=>[r,finger(100,y),{id:4,x:275,y}];
  await touch("touchStart",...pair(350));
  for (let y=360;y<=420;y+=10) await touch("touchMove",...pair(y));
  assert.ok(await page.evaluate(()=>window.actions.some(a=>a.kind==="wheel")));
  assert.deepEqual(await pressed(),[[2,true]]);
  await touch("touchCancel");
  assert.deepEqual(await pressed(),[[2,true],[2,false]]);
  assert.equal(await page.locator(".pad .held").count(),0);
  await client.detach();
  assert.deepEqual(errors,[]);
});

test("Mobile Sharing includes temporary browser publications without broadening the recipient", async t => {
  const {page,errors}=await desktopDemo(t,{userAgent:"Android Mobile",hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {createPublisher}=await import("/src/browser/browser-publisher.ts");
    app.showTask({page:"sharing"});
    app.browserWorkspace={setup:{step:"done"}};
    app.webPeers=["alex"];
    window.invitations=[];
    app.webPublisher=createPublisher("this",()=>"This phone",(peer,_,msg)=>{
      window.invitations.push([peer,msg.kind]); return true;
    }, rows=>app.webShares=rows, ()=>false);
    app.webPublisher.peers(new Set(app.webPeers));
  });
  const panel=page.locator("#ams-inline-sharing");
  const button=name=>panel.getByRole("button",{name,exact:true});
  const search=panel.getByRole("searchbox");
  await button("New share").tap();
  await panel.getByLabel("Share with device").selectOption("alex");
  await panel.getByLabel("Choose files").setInputFiles({name:"Scene notes.txt",mimeType:"text/plain",buffer:Buffer.from("test")});
  await button("Share read-only").tap();
  await panel.locator(".port.linked .publication").getByText("Scene notes.txt",{exact:true}).waitFor();
  await panel.getByRole("button",{name:/Collapse Alex/}).tap();
  await search.fill("Scene notes");
  await panel.locator(".fleet-row").getByText(/Scene notes/).waitFor();
  await button("Map").tap();
  const hub=panel.locator(".overview .share-hub");
  await hub.filter({hasText:"Alex"}).waitFor();
  assert.equal(await hub.count(),1);
  await hub.tap();
  const publication=panel.locator(".publication");
  await publication.getByText("Scene notes.txt",{exact:true}).waitFor();
  assert.match(await publication.innerText(),/Alex.*1 file.*Read-only/);
  await page.evaluate(async()=>{const {app}=await import("/src/store.svelte.ts");app.webPeers=[];app.webPublisher.peers(new Set());});
  await publication.getByText(/Offline/).waitFor();
  await button("Stop sharing").tap();
  await panel.getByText("No matching fleets").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.invitations),[["alex","invite"],["alex","revoke"]]);
  assert.deepEqual(errors,[]);
});

test("Mobile browser Sharing shows sibling reports and only live, verified management", async t => {
  const {page,errors}=await desktopDemo(t,{userAgent:"Android Mobile",hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(6500);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    const studio={name:"Sound studio",peer:"sounddesk",fleet:"their-fleet"};
    const old={name:"Old signer",peer:"retired",fleet:"old-fleet"};
    window.managementRequests=[];
    registerBrowserBackend({app_library_snapshot:()=>[],fleet_management:({input})=>{
      window.managementRequests.push(input);
      if (input.route.length) return {home:studio,device_access:true,destinations:[],
        devices:[{id:"sounddesk",label:"Studio workstation",role:"owner"}]};
      return {home:{peer:input.gateway,name:"Us",fleet:"ours"},managers:[{contact:studio,include:true}],
        destinations:[{contact:studio,id:"live",device_access:true},{contact:old,id:"stale",device_access:true}],devices:[]};
    }});
    app.browserWorkspace={setup:{step:"done"}};
    app.backendConnected=true;
    app.setLocalId("phone");
    app.ownedFleet={key:"",network_id:"private",version:1,in_fleet:true,members:[
      {device:"phone",label:"Phone",role:"controller"},{device:"laptop",label:"Laptop",role:"owner"},
      {device:"member",label:"Member",role:"member"}]};
    app.webFleetPeers=["laptop","member","stranger"];
    app.direct={...app.direct,meshSources:{laptop:[{person:{id:"person:editor",name:"Video editor"},
      nodes:["editor"],grants:[{id:"screen-g",media:"display",role:"provide",capability:"laptop:screen",label:"Screen"}]}]}};
    app.showTask({page:"sharing"});
  });
  const panel=page.locator("#ams-inline-sharing");
  const studio=panel.locator(".fleet-row").filter({hasText:"Sound studio"});
  await studio.getByText("We manage them",{exact:true}).waitFor();
  await studio.getByText("They manage us",{exact:true}).waitFor();
  await panel.locator(".fleet-row").filter({hasText:"Video editor"}).locator(".danger").filter({hasText:"Screen view on Laptop"}).waitFor();
  assert.equal(await panel.getByText(/Old signer/).count(),0);
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.managementRequests.map(r=>r.gateway))]),["laptop"]);
  await panel.getByRole("button",{name:"Map",exact:true}).tap();
  await panel.locator(".overview .wires g.management.out").waitFor({state:"attached"});
  assert.equal(await panel.locator(".overview .wires g.management.inc").count(),1);
  assert.equal(await panel.locator(".overview .share-hub").filter({hasText:"Video editor"}).count(),1);
  await page.evaluate(async()=>{const {app}=await import("/src/store.svelte.ts");app.webFleetPeers=[];});
  await panel.locator(".overview .wires g.management").first().waitFor({state:"detached"});
  await panel.getByText(/couldn’t be verified/).waitFor();
  await page.evaluate(async()=>{const {app}=await import("/src/store.svelte.ts");app.webFleetPeers=["laptop"];});
  await panel.locator(".overview .wires g.management.out").waitFor({state:"attached"});
  await panel.getByRole("button",{name:"List",exact:true}).tap();
  await studio.locator("button.person").tap();
  await studio.locator("div.management.out button").tap();
  await page.locator(".manager-read").getByText(/Studio workstation/).waitFor();
  assert.deepEqual(errors,[]);
});

test("Sharing distinguishes one-way and mutual external management from ordinary shares", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.setViewportSize({width:1330,height:950});
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    const contacts = ["Alex","Studio","Operations","Old link"].map((name,i)=>({
      name,peer:i===0?"alex":"bridge"+i,fleet:"fleet-"+i,
    }));
    const alex = app.node("alex");
    const id = contacts[1].peer;
    app.catalog.nodes.push({...alex,id,label:"Studio desktop",owner:id,
      relationship:{kind:"shared",person:{id:"person:"+id,name:"Studio"},
        grants:app.shareCapGrants("person:"+id,"console","this",app.node("this").label)}});
    registerBrowserBackend({
      fleet_management: ({input}) => {
        if (input.route?.length) {
          const home = contacts[Number(input.route[0])];
          if (home.name==="Old link") throw new Error("Removed");
          return {home,device_access:true,devices:[{id:home.peer,label:home.name+" laptop",role:"owner"}],destinations:[]};
        }
        const home = {peer:input.gateway,fleet:"home",name:"My fleet"};
        if(input.gateway!=="this") return {home,managers:[],grants:[],inactive:[],destinations:[],devices:[]};
        const managers=contacts.slice(1,3).map((contact,i)=>({contact,include:!i}));
        const destinations=contacts.map((contact,i)=>({contact,id:String(i),include:false,device_access:i!==2}));
        return {home,managers,share_sync_pending:["laptop"],grants:managers.map((g,i)=>({...g,id:"grant"+i,device_access:true})),inactive:[],destinations,devices:[]};
      },
    });
    app.backendConnected = true;
    app.showTask({page:"sharing"});
  });
  const panel=page.locator("#ams-inline-sharing");
  const studio=panel.locator(".fleet-row").filter({hasText:"Studio"});
  const alex=panel.locator(".fleet-row").filter({hasText:"Alex"});
  await studio.getByText("We manage them",{exact:true}).waitFor();
  await studio.getByText("They manage us",{exact:true}).waitFor();
  await alex.getByText("We manage them",{exact:true}).waitFor();
  await panel.getByText("Can view screens on My MacBook").waitFor();
  assert.equal(await studio.locator(".danger").count(),0);
  assert.equal(await alex.locator(".manager-summary.out").count(),0);
  assert.equal(await panel.getByText("Old link").count(),0);
  await panel.locator(".share-alerts").getByText(/Studio.*Mutual management/).waitFor();
  await panel.getByText("Operations · External management").waitFor();
  await studio.locator("button.person").click();
  await studio.locator(".wires g.management.inc").waitFor();
  assert.equal(await studio.locator(".wires g.management.out").count(),1);
  assert.equal(await studio.locator(".add-share,.port,.no-shares").count(),0);
  const shot=async name=>{
    if(process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/"+name+".png"});
  };
  await shot("sharing-management");
  await panel.getByRole("button",{name:"Map",exact:true}).click();
  await panel.locator(".overview .wires g.management.out").first().waitFor();
  assert.equal(await panel.locator(".overview .wires g.management").count(),4);
  await shot("sharing-management-map");
  await page.setViewportSize({width:390,height:890});
  const compactMap=panel.locator(".overview.compact");
  await compactMap.locator(".wires g.management").nth(3).waitFor({state:"attached"});
  const mutual=compactMap.locator(".share-hub").filter({hasText:"Studio"});
  await mutual.getByText("They manage us",{exact:true}).waitFor();
  await mutual.getByText("We manage them",{exact:true}).waitFor();
  assert.equal(await mutual.locator(".danger").count(),0);
  await shot("sharing-management-mobile-map");
  await panel.getByRole("button",{name:"List",exact:true}).click();
  await studio.locator(".wires g.management.inc").waitFor();
  await page.waitForFunction(()=>document.querySelectorAll("#ams-inline-sharing .wires g.management .wire").length===2);
  await studio.scrollIntoViewIfNeeded();
  assert.ok(await alex.locator(".manager-summary").evaluate(el=>el.offsetHeight<86));
  await shot("sharing-management-phone");
  assert.equal(await studio.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await studio.locator("div.management.out button").click();
  await page.getByRole("button",{name:/Who manages us/}).waitFor();
  await page.getByText(/1 device hasn’t confirmed share cleanup/).click();
  await page.getByText(/Old shares may still work/).waitFor();
  assert.deepEqual(errors,[]);
});

test("Sharing opens scoped fleet maps and preserves counts across views and narrow layouts", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(5000);
  await page.setViewportSize({width:1320,height:1040});
  await page.emulateMedia({reducedMotion:"no-preference"});
  const panel = page.locator("#ams-inline-sharing");
  const snapshot = async name => {
    if (!process.env.AMS_SHOTS) return;
    // Capture a consistent frame with the moving chevrons between the endpoints.
    await panel.evaluate(root => {
      for (const a of root.getAnimations({subtree:true})) {
        if (a.animationName !== "share-flow") continue;
        a.pause();
        a.currentTime = 2000;
      }
    });
    await page.screenshot({path:process.env.AMS_SHOTS+"/"+name+".png"});
  };
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const me = app.node("this");
    const alex = app.node("alex");
    const folders = (id,labels) => app.shareCapGrants("person:"+id,"files","this",me.label,
      labels.map((label,i)=>({id:"folder-"+i,label,path:""})));
    alex.relationship.grants.push(...folders("alex",["Project media"]));
    for (const [id,name,labels] of [
      ["cutroom","Studio",["Voice tracks","Sync notes","Cuts","Mixes","Client review","Artwork"]],
      ["family","Family",["Photos"]],
    ]) {
      const grants = folders(id,labels);
      if (id==="cutroom") grants.push(...app.shareCapGrants("person:cutroom","console","this",me.label));
      app.catalog.nodes.push({...alex,id,owner:id,label:name+" laptop",online:id!=="family",
        relationship:{kind:"shared",person:{id:"person:"+id,name},grants}});
    }
    app.showTask({page:"sharing"});
  });
  const alex = panel.locator(".fleet-row").filter({has:page.locator("button.person").filter({hasText:"Alex"})}).first();
  const studio = panel.locator(".fleet-row").filter({hasText:"Studio"}).first();
  await alex.waitFor();
  assert.equal(await panel.locator(".share-map").count(),0);
  await panel.getByText("Can view screens on My MacBook").waitFor();
  await snapshot("sharing-list");
  await alex.locator("button.person").click();
  await alex.locator(".wires g").first().waitFor({state:"attached"});
  assert.equal(await alex.locator(".out .port").count(),3);
  assert.equal(await alex.locator(".inc .port").count(),4);
  assert.equal(await alex.locator(".wires g").count(),7);
  const checkMap = async (map, peers, narrow = false) => {
    await map.locator(".wires g").first().waitFor({state:"attached"});
    await map.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await map.locator(".local-fleet").count(),1);
    assert.equal(await map.locator(".share-hub").count(),peers);
    const result = await map.evaluate((board, direct) => {
      const local = board.querySelector(".local-fleet").getBoundingClientRect();
      const others = [...board.querySelectorAll("[data-hub]")].map(b => b.getBoundingClientRect());
      const lines = [...board.querySelectorAll(".wires g")];
      return {
        ordered: others.every(peer => local.right < peer.left),
        counts: ["out","inc"].every(side => board.querySelectorAll(".wires g."+side).length ===
          board.querySelectorAll(board.classList.contains("compact") ? ".flows ."+side : ".lane."+side+(direct ? "" : " .port")).length),
        directions: lines.every(line => {
          const sign = line.classList.contains("out") ? 1 : -1;
          const legs = [...line.querySelectorAll(".wire")];
          if (direct) {
            const start = line.querySelector("circle").getBoundingClientRect();
            const tip = line.querySelector(".arrowhead").getBoundingClientRect();
            const anchor = sign > 0 ? tip : start;
            const peer = others.find(b => b.top <= anchor.top && b.bottom >= anchor.bottom);
            if (!peer) return false;
            const from = sign > 0 ? local : peer, to = sign > 0 ? peer : local;
            if (Math.abs(start.x+start.width/2 - (sign > 0 ? from.right : from.left)) > 2 ||
                Math.abs(sign > 0 ? tip.right-to.left : tip.left-to.right) > 2 ||
                start.top < from.top || start.bottom > from.bottom || tip.top < to.top || tip.bottom > to.bottom) return false;
          }
          return legs.length === (direct ? 1 : 2) && line.querySelectorAll(".arrowhead").length === legs.length &&
            legs.every(p => (p.getPointAtLength(p.getTotalLength()).x - p.getPointAtLength(0).x)*sign > 10);
        }),
        fits: board.scrollWidth <= board.clientWidth + 1,
      };
    },narrow);
    assert.ok(result.ordered && result.counts && result.directions && result.fits, JSON.stringify(result));
  };
  const checkHost=async map=>{
    const host=map.locator(".lane.out .share-host").first();
    await host.locator(".host-heading").hover();
    await map.locator(".wires g.lit").first().waitFor({state:"attached"});
    const id=await host.getAttribute("data-host");
    const expected=await map.locator(".port").evaluateAll((ports,key)=>ports.filter(p=>p.dataset.source===key).length,id);
    assert.equal(await map.locator(".wires g.lit").count(),expected);
    assert.equal(await map.locator(".wires g.inc.lit").count(),0);
    await page.mouse.move(0,0);
  };
  await checkMap(alex.locator(".share-map"),1);
  await checkHost(alex);
  const moving = alex.locator(".traveler").first();
  const checkMotion = async () => {
    for (const [side,sign] of [["out",1],["inc",-1]]) {
      const distance = await alex.locator(".wires g."+side+" .traveler").first().evaluate(el => {
        const flow = el.getAnimations().find(a => a.animationName === "share-flow");
        flow.pause();
        flow.currentTime = 1000;
        const x = el.getBoundingClientRect().x;
        flow.currentTime = 3500;
        return el.getBoundingClientRect().x - x;
      });
      assert.ok(distance*sign > 10, side+" arrow should travel toward the recipient");
    }
  };
  await checkMotion();
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await moving.evaluate(el=>getComputedStyle(el).display),"none");
  assert.equal(await alex.locator(".arrowhead").count(),14);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.mouse.move(0,0);
  await snapshot("sharing-map");
  await studio.locator("button.person").click();
  assert.equal(await panel.locator(".share-map").count(),2);
  assert.equal(await studio.locator(".inc .port").count(),0);
  assert.equal(await studio.locator(".risky").count(),1);
  await studio.getByRole("button",{name:/Show 4 more/}).click();
  await studio.locator(".wires g").nth(6).waitFor({state:"attached"});
  assert.equal(await studio.locator(".out .port").count(),7);
  await panel.getByRole("button",{name:"Map",exact:true}).click();
  await panel.locator(".overview .share-hub").first().waitFor();
  await checkMap(panel.locator(".overview"),3);
  await checkHost(panel.locator(".overview"));
  assert.equal(await panel.locator(".overview .local-fleet .host-art[title='My MacBook']").count(),1);
  await snapshot("sharing-overview");
  const overview = panel.locator(".overview");
  await overview.getByRole("button",{name:/Show 4 more/}).click();
  await overview.locator(".wires g").nth(14).waitFor({state:"attached"});
  await checkMap(overview,3);
  assert.equal(await overview.locator(".port").count(),15);
  await page.setViewportSize({width:390,height:844});
  // Resizing keeps the selected mode. The phone draws one direct path per direction.
  await panel.locator(".overview.compact .flows").first().waitFor();
  await checkMap(overview,3,true);
  assert.equal(await overview.locator(".danger").count(),2);
  await snapshot("sharing-overview-phone");
  await page.setViewportSize({width:320,height:740});
  await checkMap(overview,3,true);
  await panel.getByRole("searchbox").fill("Family");
  await checkMap(overview,1,true);
  await panel.getByRole("searchbox").clear();
  await page.setViewportSize({width:1320,height:1040});
  await overview.locator(".port").first().waitFor();
  await checkMap(overview,3);
  await page.setViewportSize({width:390,height:844});
  await overview.locator(".flows").first().waitFor();
  await overview.locator(".share-hub").filter({hasText:"Alex"}).click();
  await checkMap(studio.locator(".share-map"),1,true);
  assert.equal(await panel.locator(".overview").count(),0);
  await studio.locator("button.person").click();
  await page.mouse.move(0,0);
  await alex.locator("button.person").evaluate(b=>b.scrollIntoView({block:"start"}));
  await checkMap(alex.locator(".share-map"),1,true);
  await snapshot("sharing-inline-phone");
  await checkMotion();
  await page.setViewportSize({width:320,height:740});
  await checkMap(alex.locator(".share-map"),1,true);
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.setViewportSize({width:390,height:844});
  await panel.getByRole("searchbox").fill("Family");
  assert.equal(await panel.locator(".share-map").count(),0);
  await panel.getByRole("searchbox").clear();
  assert.equal(await alex.locator(".share-map").count(),1);
  await panel.getByRole("searchbox").fill("Project media");
  await alex.getByRole("button",{name:/Manage Terminal/}).click();
  await alex.locator('[data-choice="terminal"]:focus[aria-pressed="true"]').waitFor();
  await alex.getByRole("button",{name:/Manage Project media/}).click();
  await alex.locator('[data-choice="folder:folder-0"]:focus[aria-pressed="true"]').waitFor();
  assert.equal(await alex.getByRole("radio",{checked:true}).inputValue(),"this");
  await alex.locator(".share-editor").getByRole("button",{name:/Project media/}).click();
  assert.ok(await alex.locator("button.person").isDisabled());
  assert.ok(await panel.getByRole("searchbox",{name:"Find a fleet, device or item"}).isDisabled());
  assert.ok(await panel.getByRole("button",{name:"Map",exact:true}).isDisabled());
  // A refresh can make this fleet stop matching the query during an edit.
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const grants = app.node("alex").relationship.grants;
    grants.find(g=>g.capability==="this:folder:folder-0").label = "My MacBook: share New label";
  });
  await alex.getByText("Discard",{exact:true}).click();
  await panel.getByText("No matching fleets").waitFor();
  await panel.getByRole("searchbox").clear();

  // Dismissed shares have their own direction and never become outgoing access.
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {person,grants} = app.node("alex").relationship;
    app.durableShares = [{person,nodes:["alex"],out_grants:[],in_grants:[],
      dismissed_grants:grants.filter(g=>g.capability==="alex:terminal")}];
  });
  await panel.getByRole("button",{name:/Dismissed \(1\)/}).click();
  await panel.getByRole("button",{name:/Restore Terminal from Alex/}).waitFor();
  assert.equal(await panel.locator(".out .port").count(),0);
  await panel.getByRole("button",{name:"Back to Sharing"}).click();
  assert.deepEqual(errors,[]);
});

test("Share from ranks 17 devices, filters without switching and keeps edits per source", async t => {
  const {page,errors} = await desktopDemo(t);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const desk = app.node("desk");
    app.catalog.nodes = [app.node("this"),desk,app.node("alex")];
    const names = ["Studio Mac","Audio booth","Capture","Color suite","Edit bay","File server",
      "Graphics","Library","Mix room","Office","Studio laptop","Studio display",
      "Archive","Remote office","Travel laptop"];
    for (const [i,label] of names.entries()) {
      app.ownedFleet.members.push({device:"station"+i,label,role:i===0?"controller":"member"});
      app.catalog.nodes.push({...desk,id:"station"+i+"-ABCDE",label,online:i<12,hostname:i===11?"MONITOR-12":"",
        summary:{...desk.summary,os:i%3===0?"macOS 15":"Windows 11"}});
    }
    // Studio Mac has two active connections, Desk PC one, and My MacBook
    // has the most saved shares among the devices without a connection.
    app.catalog.routes = ["station0","station0-ABCDE","desk"].map((node,i)=>({
      id:"live"+i,from:node+":terminal",to:"alex:term-view:"+i,media:"generic",
    }));
    app.showTask({page:"sharing"});
  });
  const panel = page.locator("#ams-inline-sharing");
  await panel.locator("button.person").filter({hasText:"Alex"}).first().click();
  await panel.locator(".add-share").click();
  const picker = panel.locator(".share-sources");
  const list = picker.getByRole("radiogroup",{name:"Share from"});
  const search = picker.getByRole("searchbox");
  const radio = list.getByRole("radio");
  const names = () => radio.evaluateAll(items=>items.map(n=>n.getAttribute("aria-label")));
  const visible = () => list.evaluate(el=>{
    const {top,bottom}=el.getBoundingClientRect();
    return [...el.querySelectorAll(".source-card")].filter(card=>{
      const box=card.getBoundingClientRect();
      return box.top>=top-1 && box.bottom<=bottom+1;
    }).length;
  });
  const shot = async name => {
    if (process.env.AMS_SHOTS) await picker.screenshot({path:process.env.AMS_SHOTS+"/"+name+".png",animations:"disabled"});
  };
  await list.waitFor();
  assert.equal(await radio.count(),17);
  assert.deepEqual((await names()).slice(0,4),["Studio Mac","Desk PC","My MacBook","Audio booth"]);
  assert.deepEqual((await names()).slice(-3),["Archive","Remote office","Travel laptop"]);
  assert.equal(await visible(),6);
  assert.equal(await list.locator("button").count(),0);
  await shot("source-picker");
  await panel.locator(".share-editor").getByRole("button",{name:/Device access/}).click();
  await panel.locator('[data-choice="terminal"]').click();
  await search.fill("MONITOR-12");
  assert.deepEqual(await names(),["Studio display (MONITOR-12)"]);
  await radio.click();
  await search.clear();
  assert.equal(await list.getByRole("radio",{checked:true}).inputValue(),"station11-ABCDE");
  assert.ok(await list.evaluate(el=>el.scrollTop>0));
  await search.fill("missing");
  await picker.getByText("No matching devices").waitFor();
  await search.fill("macbook");
  await radio.click();
  await search.clear();
  await panel.locator(".share-editor").getByRole("button",{name:/Device access/}).click();
  assert.equal(await panel.locator('[data-choice="terminal"]').getAttribute("aria-pressed"),"false");
  await page.setViewportSize({width:390,height:844});
  assert.equal(await visible(),6);
  await shot("source-phone");
  await search.fill("STUDIO");
  assert.equal(await radio.count(),3);
  await shot("source-filter");
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors,[]);
});

test("Sharing and Devices review persistent access twice and leave routine edits alone", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(5500);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const me = app.node(app.localId);
    me.sites = [{id:"tcp:443",label:"Studio dashboard",port:443,scheme:"https",loopback:true},
      {id:"tcp:8080",label:"Build reports",port:8080,scheme:"http",loopback:true}];
    const peer = app.node("alex");
    peer.relationship.grants = [
      ...peer.relationship.grants.filter(g => g.capability.startsWith("alex:")),
      ...app.shareCapGrants("person:alex","files",me.id,me.label,[{id:"photos",label:"Project photos",path:""}]),
      ...app.shareCapGrants("person:alex","sites",me.id,me.label,[],me.sites.slice(0,1)),
    ];
    window.updates = [];
    app.replaceDeviceShare = async (sender,receiver,next) => {
      window.updates.push({sender,receiver,grants:next.map(g=>g.capability)});
      peer.relationship.grants = [...peer.relationship.grants.filter(g=>g.capability.startsWith("alex:")), ...next];
      return true;
    };
    app.showTask({page:"sharing"});
  });
  const button = (scope, name) => scope.getByRole("button", {name});
  const snapshot = async name => {
    if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/"+name+".png",animations:"disabled"});
  };
  const writes = () => page.evaluate(()=>window.updates);
  const panel = page.locator("#ams-inline-sharing");
  const fleet = panel.locator("button.person").filter({hasText:"Alex"}).first();
  await fleet.click();
  await panel.locator(".add-share").click();
  const edit = panel.locator(".share-editor");
  await button(edit,/Project photos/).waitFor();
  await edit.getByText("Services", {exact:true}).waitFor();
  await snapshot("sharing-desktop");
  await button(edit,/Build reports/).click();
  await button(panel,/Apply changes/).click();
  assert.equal((await writes()).length,1);
  assert.ok((await writes())[0].grants.includes("this:site:tcp:8080"));
  await button(edit,/Device access/).click();
  await button(edit,/^Terminal/).click();
  await button(panel,/Review access/).click();
  const review = page.locator('dialog[open][aria-labelledby="risk-heading"]');
  await review.getByText("Chat or call").waitFor();
  await review.getByText("External management").waitFor();
  await snapshot("sharing-options");
  await button(review,/Continue with Terminal/).click();
  assert.equal(await button(review,/Grant Terminal/).isDisabled(), true);
  await review.getByText("My MacBook").waitFor();
  await snapshot("sharing-confirm");
  await button(review,"Cancel").click();
  await review.waitFor({state:"hidden"});
  assert.equal((await writes()).length,1);
  await button(panel,/Review access/).click();
  await button(review,/Continue with Terminal/).click();
  await review.getByRole("checkbox").check();
  await button(review,/Grant Terminal/).click();
  assert.ok((await writes())[1].grants.includes("this:terminal"));
  await button(edit,/^Terminal/).click();
  await button(panel,/Apply changes/).click();
  assert.equal((await writes()).length,3);
  assert.ok(!(await writes())[2].grants.includes("this:terminal"));
  await button(panel,"Undo").click();
  await button(panel,/Review access/).click();
  await button(review,"Go back").click();
  await button(panel,"Discard").click();
  assert.equal((await writes()).length,3);
  await page.setViewportSize({width:390,height:780});
  assert.equal(await fleet.getAttribute("aria-expanded"), "true");
  await edit.waitFor();
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await snapshot("sharing-phone");
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.openShareFlow(app.localId, "alex", ["console"]);
  });
  const flow = page.getByRole("dialog",{name:"Manage share"});
  await button(flow,/Review access/).waitFor();
  await snapshot("devices-sharing");
  await button(flow,/Review access/).click();
  await button(review,/Continue with Remote Control/).click();
  await review.getByText(/Keyboard and mouse/).waitFor();
  await page.keyboard.press("Escape");
  await review.waitFor({state:"hidden"});
  assert.ok(await flow.isVisible());
  assert.equal((await writes()).length,3);
  await button(flow,/Review access/).click();
  await button(review,/Continue with Remote Control/).click();
  await review.getByRole("checkbox").check();
  await button(review,/Grant Remote Control/).click();
  assert.ok((await writes())[3].grants.includes("this:control"));
  await flow.waitFor({state:"hidden"});
  // The separate graph route prompt also issues a persistent grant.
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.pendingShare = {from:"this:screen",to:"alex:display",fromLabel:"Screen",toLabel:"Monitor",
      requests:[{node:"alex",person:"person:alex",personName:"Alex",media:"display",
        role:"provide",capability:"this:screen",description:"See all screens on this machine"}]};
    window.allowed = 0;
    app.approvePendingShare = () => { window.allowed++; app.pendingShare = null; };
  });
  const route = page.getByRole("dialog",{name:"Permission needed"});
  await button(route,/Review access/).click();
  await button(review,/Continue with Remote Control/).click();
  assert.equal(await page.evaluate(()=>window.allowed),0);
  await review.getByRole("checkbox").check();
  await button(review,"Allow & connect").click();
  assert.equal(await page.evaluate(()=>window.allowed),1);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.catalog.nodes = app.catalog.nodes.filter(n => app.isMyDevice(n.id));
  });
  await button(panel,"Find a fleet").waitFor();
  await snapshot("sharing-first-use");
  await button(panel,"Find a fleet").click();
  const finder = page.getByRole("dialog",{name:"Find a fleet"});
  await finder.getByRole("button",{name:"Scan QR code"}).waitFor();
  await finder.getByLabel("Their Connect Number").waitFor();
  await finder.getByRole("button",{name:"Send request"}).waitFor();
  assert.deepEqual(errors,[]);
});

test("Console launches prefer management and exact shares over Support history", async t => {
  const {page, errors} = await desktopDemo(t);
  const result = await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const node = app.node("alex");
    const grants = node.relationship.grants;
    const attempts = [];
    app.cecCustomers = [{node:"alex-A1234", online:true, label:"Alex"}];
    app.openCecSupportFlowFor = id => attempts.push(["request", id]);
    // Stop at the OS window boundary. Keep the actual launch and permission checks.
    app.openConsoleHere = (id, source, view) => attempts.push(["console", id, source ?? null, view]);
    app.openConsole("alex-A1234", "screen:2");
    app.openTerminal("alex-A1234");
    attempts.push(["terminal", app.terminalNodeId]);
    app.closeTerminal();
    const initial = app.consoleAccess(node);
    const control = app.ownedConnect(app.localId + ":keyboard-mouse", "alex:control");
    const wired = !!control && !app.pendingShare;
    if (control) await app.disconnect(control.id);
    const session = {session_id:"test", peer:node.id};
    app.applyCecSession({...session, state:"active"});
    const shared = ["remote", "control", "terminal"].map(kind => app.consoleSource(node, kind));
    app.openConsole(node.id);
    app.backendConnected = true;
    app.managedDevices = [node.id];
    const managed = ["remote", "control", "terminal"].map(kind => app.consoleSource(node, kind));
    app.openConsole(node.id);
    app.managedDevices = [];
    app.backendConnected = false;
    app.applyCecSession({...session, state:"ended"});

    node.relationship.grants = grants.filter(g => g.id === "g-alex-screen");
    app.openConsole(node.id, "screen:2", true);
    const view = app.consoleAccess(node);
    node.relationship.grants = grants.filter(g => g.id === "g-alex-term");
    const terminalOnly = app.consoleAccess(node);
    app.openTerminal(node.id);
    attempts.push(["terminal", app.terminalNodeId]);
    app.closeTerminal();
    app.openConsole(node.id);
    app.applyCecSession({session_id:"approved", peer:node.id, state:"active"});
    app.openConsole(node.id);
    const approved = app.consoleSource(node, "remote");
    node.relationship.grants = grants.filter(g => g.id.startsWith("g-out-"));
    const noTerminal = !app.terminalAllowed(node);
    app.applyCecSession({session_id:"approved", peer:node.id, state:"ended"});
    app.cecCustomers = [];
    const denied = app.consoleSource(node, "remote");
    // The browser can be in a live Support chat with the same shared peer.
    app.browserWorkspace = {};
    app.browserSupportNode = node.id;
    node.features.push("toolbox-v1");
    const browser = () => [app.usesSupportConsole(node.id), app.webToolboxAccess(node.id), app.terminalAllowed(node)];
    const supportOnly = browser();
    node.relationship.grants = grants;
    const overlap = browser();
    app.browserSupportNode = null;
    const after = browser();
    app.browserWorkspace = undefined;
    return {attempts, initial, wired, shared, managed, view, terminalOnly, approved, noTerminal, denied,
      supportOnly, overlap, after};
  });
  assert.deepEqual(result.attempts, [
    ["console","alex","screen:2",false], ["terminal","alex"],
    ["console","alex",null,false], ["console","alex",null,false],
    ["console","alex","screen:2",true], ["terminal","alex"], ["request","alex"], ["console","alex",null,false],
  ]);
  assert.ok(result.initial.remote && result.initial.control && result.initial.terminal);
  assert.ok(result.wired, "shared keyboard and mouse connect without a grant prompt");
  assert.deepEqual(result.shared, ["share", "share", "share"]);
  assert.deepEqual(result.managed, ["management", "management", "management"]);
  assert.ok(result.view.remote && !result.view.control && !result.view.clipboard && !result.view.terminal);
  assert.ok(result.terminalOnly.terminal && !result.terminalOnly.remote && !result.terminalOnly.control);
  assert.deepEqual(result.supportOnly, [true, "support", false]);
  assert.deepEqual(result.overlap, [false, "mesh", true]);
  assert.deepEqual(result.after, result.overlap);
  assert.equal(result.approved, "support");
  assert.equal(result.noTerminal, true);
  assert.equal(result.denied, null);
  assert.deepEqual(errors, []);
});

test("Sharing review links focus exact resources without changing access", async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.setViewportSize({width:1320,height:940});
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    window.writes=0;
    app.replaceDeviceShare=async()=>{window.writes++;return false};
    app.showTask({page:"sharing",selected:JSON.stringify(["share","person:alex","By you","g-out-term"])});
  });
  const panel=page.locator("#ams-inline-sharing");
  const choice=panel.locator('[data-choice="terminal"].linked');
  await choice.waitFor();
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  assert.equal(await panel.locator(".port.linked").count(),1);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.reviewShare({peer:"alex",source:"alex",direction:"inc",grant:"g-alex-term"});
  });
  await panel.locator(".inc .port.linked").filter({hasText:"Terminal"}).waitFor();
  assert.equal(await panel.locator(".share-editor").count(),0);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.reviewShare({peer:"alex",source:"this",direction:"out",grant:"revoked"});
  });
  await panel.getByText(/no longer listed/).waitFor();
  assert.equal(await panel.locator(".share-editor").count(),0);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.showTask({page:"devices"});
    app.openShareFlow("this","alex");
  });
  const preview=page.locator(".sharing-preview");
  await preview.locator(".wires .wire").first().waitFor({state:"attached"});
  if(process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/sharing-review.png"});
  await page.setViewportSize({width:390,height:810});
  assert.ok(await preview.evaluate(p=>p.scrollWidth<=p.clientWidth+1));
  await preview.locator(".out .open-share").filter({hasText:"Terminal"}).click();
  await choice.waitFor();
  assert.equal(await page.evaluate(()=>window.writes),0);
  assert.deepEqual(errors,[]);
});

test("Managed Remote Control discovers a fleet with no shares and connects a KVM on demand",async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(7000);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    const contact={peer:"alex",fleet:"studio-test",name:"Studio"};
    Object.assign(app.node("alex"),{relationship:{kind:"unclaimed"}});
    const kvm={...app.node("kvm"),id:"switch",label:"Managed switch",owner:"alex",fleetId:"studio-test",kvm:{attachedTo:"alex",web:"tcp:80"},relationship:{kind:"unclaimed"}};
    app.catalog.nodes.push(kvm);
    for(const [id,media,flow] of [["screen","display","source"],["control","input","sink"]])
      app.catalog.capabilities.push({node:"switch",id:"switch:"+id,media,flow,label:id});
    window.connections=[];window.launches=[];
    registerBrowserBackend({fleet_management:({input})=>{
      if(input.kind==="connect"){
        window.connections.push(input.device);
        if(!window.allow) throw Error("Access removed");
        app.managedDevices=[input.device];
        return {};
      }
      if(input.route?.length) return {home:contact,device_access:true,destinations:[],devices:[
        {id:"alex",label:"Laptop",role:"owner",device_access:true},
        {id:"switch",label:"Managed switch",role:"member",fixed:true,kvm_host:"alex",device_access:true},
        {id:"archived",label:"Roster only",role:"member",device_access:true},
        {id:"excluded",label:"Excluded member",role:"member",device_access:false},
        {id:"unclaimed",label:"Unclaimed offer",role:"available",device_access:true}
      ]};
      return {home:{name:"Home",peer:input.gateway,fleet:"home"},devices:[],
        destinations:input.gateway==="this"?[{id:"link",contact,device_access:true}]:[]};
    }});
    app.openConsole=(id,screen,view)=>window.launches.push([id,view,app.consoleSource(app.node(id),"remote")]);
    app.backendConnected=true;
    app.showTask({page:"remote"});
  });
  await page.getByRole("button",{name:"List",exact:true}).click();
  await page.locator(".row").filter({hasText:"Managed switch"}).waitFor();
  await page.locator(".row").filter({hasText:"Roster only"}).waitFor();
  assert.equal(await page.locator(".row").filter({hasText:/Excluded member|Unclaimed offer/}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.connections),[]);
  await page.getByRole("button",{name:"Nodes",exact:true}).click();
  const card=page.locator(".detail.mini").filter({hasText:"Managed switch"});
  await card.getByRole("button",{name:"View",exact:true}).click();
  await page.waitForFunction(()=>window.connections.length===1);
  assert.deepEqual(await page.evaluate(()=>window.launches),[]);
  await page.evaluate(()=>{window.allow=true;});
  await card.getByRole("button",{name:"Control",exact:true}).click();
  await page.waitForFunction(()=>window.launches.length===1);
  assert.deepEqual(await page.evaluate(()=>window.launches),[["switch",false,"management"]]);
  assert.equal(await card.getByRole("button",{name:"Wi-Fi"}).count(),0);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.showTask({page:"terminal"});
  });
  await page.locator(".term-card").filter({hasText:"Alex's laptop"}).waitFor();
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.showTask({page:"sites"});
  });
  await page.locator(".row").filter({hasText:"Alex's laptop"}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.connections),["switch","switch"]);
  assert.deepEqual(errors,[]);
});

test("A scoped screen from the attached host lists only that KVM and cannot administer it",async t=>{
  const {page,errors}=await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const kvm={...app.node("kvm"),id:"switch",label:"Shared switch",owner:"other",kvm:{attachedTo:"alex"},relationship:{kind:"unclaimed"}};
    app.catalog.nodes.push(kvm);
    app.catalog.capabilities.push({node:"switch",id:"switch:screen",media:"display",flow:"source",label:"screen"});
    window.offer=grants=>app.applyDurableShares([{person:{id:"person:alex",name:"Alex"},nodes:["alex"],in_grants:grants,out_grants:[],grants}]);
    window.offer([{id:"screen",media:"display",role:"provide",capability:"switch:screen"}]);
    app.showTask({page:"remote"});
  });
  await page.getByRole("button",{name:"Nodes",exact:true}).click();
  const card=page.locator(".detail.mini").filter({hasText:"Shared switch"});
  await card.getByRole("button",{name:"View",exact:true}).waitFor();
  assert.ok(await card.getByRole("button",{name:"Control",exact:true}).isDisabled());
  assert.equal(await card.getByRole("button",{name:/Power|Install media|Web console/}).count(),0);
  await page.evaluate(()=>window.offer([{id:"host",media:"display",role:"provide",capability:"alex:screen"}]));
  await card.waitFor({state:"detached"});
  assert.deepEqual(errors,[]);
});

test("Remote control shares verified fleet gears between List and Nodes", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend} = await import("/src/browser/browser-backend.ts");
    const contact = {peer:"alex", fleet:"studio-test", name:"Studio"};
    window.probes = 0;
    registerBrowserBackend({
      fleet_management: ({input}) => {
        if (input.route?.length) {
          if (input.task.op === "probe") ++window.probes;
          return {home:contact, destinations:[], devices:[
            {id:"alex", label:"Managed test laptop", role:"owner", signer:true, fixed:false},
          ]};
        }
        return {home:{name:"Home Lab",peer:"this",fleet:"home"}, devices:[], grants:[], inactive:[],
          destinations:input.gateway === "this" ? [{contact, id:"bridge", include:false}] : []};
      },
    });
    app.showTask({page:"remote"});
  });
  await page.getByRole("button", {name:"List", exact:true}).click();
  const local = page.getByRole("button", {name:"Fleet settings", exact:true});
  const managed = page.getByRole("button", {name:/^Manage Alex's fleet · studio-t/});
  await local.waitFor();
  // A shared desktop by itself doesn't grant a management shortcut.
  assert.equal(await page.locator(".fleet-gear").count(), 1);
  await page.evaluate(async () => { (await import("/src/store.svelte.ts")).app.backendConnected = true; });
  await managed.waitFor();
  const color = await managed.evaluate(el => getComputedStyle(el).color);
  await page.getByRole("button", {name:"Nodes", exact:true}).click();
  await page.locator(".section-header .fleet-gear").first().waitFor();
  await local.waitFor();
  assert.equal(await managed.evaluate(el => getComputedStyle(el).color), color);
  await managed.click();
  await page.getByText("Managed test laptop", {exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.probes), 1);
  assert.deepEqual(errors, []);
});

test("Remote control keeps the chosen display and sends one explicit mode from either view", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    window.sessions = [];
    app.openConsole = (...args) => window.sessions.push(args);
    app.showTask({page:"remote", selected:"remote:desk"});
  });
  const toggle = page.getByRole("group", {name:"Remote control view"});
  const view = name => toggle.getByRole("button", {name, exact:true});
  assert.equal(await view("Nodes").getAttribute("aria-pressed"),"true");
  await view("List").click();
  assert.equal(await view("List").getAttribute("aria-pressed"),"true");
  const selected = page.locator(".detail").filter({has:page.getByRole("combobox", {name:"Display"})}).first();
  const screens = selected.getByRole("combobox", {name:"Display"});
  const [id] = await screens.selectOption({index:1});
  const click = name => selected.getByRole("button", {name,exact:true}).click();
  const actions = () => selected.locator(".session-actions button").evaluateAll(buttons =>
    buttons.map(button => ({
      width:button.offsetWidth, height:button.offsetHeight,
      icon:!!button.querySelector("svg"), fill:getComputedStyle(button).backgroundImage
    })));
  const large = await actions();
  assert.ok(large.every(b => b.icon));
  assert.notEqual(large[0].fill,large[1].fill);
  await click("Control");
  if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/remote-list.png"});
  await view("Nodes").click();
  assert.ok(await page.locator(".detail.mini").count() > 1);
  const mini = await actions();
  assert.equal(mini.length,2);
  mini.forEach((b, i) => {
    assert.ok(b.icon && b.height < large[i].height && b.width < large[i].width);
    assert.equal(b.fill,large[i].fill);
  });
  assert.equal(await screens.inputValue(),id);
  await click("View");
  const icon = selected.getByRole("button", {name:"Show in Devices"});
  await icon.hover();
  await page.locator(".graph-tip").getByText("Show in Devices").waitFor();
  await page.mouse.move(0,0);
  await page.locator(".graph-tip").waitFor({state:"detached"});
  const cards = page.locator(".detail.mini");
  const layout = await cards.evaluateAll(els => els.map(el => {
    const {x,y,width,height}=el.getBoundingClientRect();
    return {x,y,width,height};
  }));
  assert.equal(new Set(layout.map(c=>c.y)).size,1, "both fleets share the same row");
  assert.ok(layout.every(c => c.height < 215),JSON.stringify(layout));
  const home = page.locator(".fleets .section.mine");
  assert.equal(await home.locator(".section-count").textContent(),"4 / 4 online");
  assert.deepEqual(await home.locator(".node-label").allTextContents(),["Desk PC","KVM-Desk PC","Conference puck","Living-room TV"]);
  assert.equal(await home.locator(".role-badge.owner").count(),1);
  assert.equal(await home.locator(".role-badge.manager").count(),1);
  const alex = page.locator('.fleets [data-section-key="fleet:person:alex"]');
  const tint = locator => locator.evaluate(el => getComputedStyle(el).getPropertyValue("--group"));
  const otherFleetColor = await tint(alex);
  assert.ok(otherFleetColor && otherFleetColor !== await tint(home));
  if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/remote-nodes.png"});
  await home.locator(".section-head").click();
  assert.equal(await cards.count(),1);
  const search=page.getByRole("searchbox",{name:"Search remote control"});
  await search.fill("Alex");
  assert.equal(await tint(alex),otherFleetColor);
  await search.fill("Desk PC");
  assert.equal(await screens.inputValue(),id,"search opens a folded match with its selected screen");
  await search.fill("");
  assert.equal(await cards.count(),1,"clearing search restores the previous folds");
  await home.locator(".section-head").click();
  assert.equal(await screens.inputValue(),id);
  for (const width of [1720, 900, 620, 320, 390]) {
    await page.setViewportSize({width,height:844});
    assert.ok(await page.locator(".viewport").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await cards.evaluateAll(els => els.every(el => el.scrollWidth<=el.clientWidth+1)));
    if (width === 900) {
      assert.equal((await home.boundingBox()).y,(await alex.boundingBox()).y);
    }
    const heading = await page.locator(".app-title").boundingBox();
    assert.ok(heading.height < 72, JSON.stringify(heading));
  }
  if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/remote-phone.png"});
  const [other] = await screens.selectOption({index:2});
  await click("Control");
  await view("List").click();
  assert.equal(await screens.inputValue(),other);
  await click("View");
  assert.deepEqual(await page.evaluate(()=>window.sessions),[
    ["desk",id,false],["desk",id,true],["desk",other,false],["desk",other,true]
  ]);
  // A screen grant without input must not enable Control on either card.
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    const access = app.consoleAccess.bind(app);
    app.consoleAccess = node => ({...access(node), control:false});
  });
  await page.setViewportSize({width:1320,height:825});
  for (const layout of ["Nodes","List"]) {
    await view(layout).click();
    assert.ok(await selected.getByRole("button", {name:"Control",exact:true}).isDisabled());
    await click("View");
    assert.deepEqual(await page.evaluate(()=>window.sessions.at(-1)),["desk",other,true]);
    if (layout==="Nodes") {
      await page.getByRole("button", {name:"Power",exact:true}).first().hover();
      await page.getByRole("tooltip").getByText("Power", {exact:true}).waitFor();
      assert.equal(await page.getByRole("tooltip").count(),1);
    }
  }
  assert.deepEqual(errors,[]);
});

test("Popout Refresh sits before Minimize and runs AMS checks and hooks only in that window", async t => {
  const {page, errors} = await desktopDemo(t);
  const controls = ".window-controls";
  await page.addInitScript(() => {
    window.__AMS_FRAME__ = {height:32, custom:true, windows:true, macos:false};
  });
  await page.reload();
  await page.locator(controls + " [aria-label=Minimize]").waitFor();
  assert.equal(await page.getByRole("button", {name:"Refresh", exact:true}).count(), 1);
  assert.equal(await page.locator(controls + " [aria-label=Refresh]").count(), 0);
  await page.evaluate(async () => {
    const {windowRefresh} = await import("/src/window-refresh.ts");
    window.mainCalls = 0;
    windowRefresh.subscribe(() => { window.mainCalls++; });
  });

  const popout = await page.context().newPage();
  popout.on("pageerror", error => errors.push(error.message));
  popout.setDefaultTimeout(12000);
  await popout.addInitScript(() => {
    const mode = location.hash;
    window.__AMS_FRAME__ = {height:32, custom:mode !== "#system", windows:false, macos:mode === "#mac"};
  });
  // Mount a real standalone task in the demo without starting native services.
  await popout.route("**/src/main.ts", route => route.fulfill({contentType:"application/javascript", body:`
    import {app} from "/src/store.svelte.ts";
    app.appWindow = "devices";
    app.openTask("devices");
    await import("/src/main.ts?popout-demo");
  `}));
  await popout.goto(page.url());
  const refresh = popout.getByRole("button", {name:"Refresh", exact:true});
  await refresh.waitFor();
  assert.equal(await popout.locator(controls + " [aria-label=Refresh] + [aria-label=Minimize]").count(), 1);
  await popout.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {windowRefresh} = await import("/src/window-refresh.ts");
    window.steps = [];
    window.__TAURI_INTERNALS__ = { invoke: async cmd => { window.steps.push(cmd); } };
    for (const method of ["hydrateFromBackend", "refreshNetworkLists", "syncMeshGraph",
        "refreshSession", "checkUpdates", "loadAlwaysOn"]) {
      app[method] = async () => { window.steps.push(method); return true; };
    }
    windowRefresh.subscribe(() => new Promise(resolve => {
      window.steps.push("view");
      window.finishView = resolve;
    }));
  });
  await refresh.click();
  await popout.waitForFunction(() => !!window.finishView);
  assert.ok(await refresh.isDisabled());
  const steps = await popout.evaluate(() => { window.finishView(); return window.steps; });
  assert.equal(steps.filter(s => s === "refresh_node").length, 1);
  assert.ok(steps.indexOf("syncMeshGraph") >= 0 && steps.indexOf("refreshSession") > steps.indexOf("syncMeshGraph"));
  assert.ok(steps.indexOf("view") > steps.indexOf("refreshSession"));
  await popout.locator(controls + " [aria-label=Refresh]:enabled").waitFor();
  assert.equal(await page.evaluate(() => window.mainCalls), 0);
  // The popout's native Close must stay accessible over both top-layer
  // popovers and modal dialogs. Do not dismiss the dialog as a substitute.
  await popout.evaluate(() => {
    window.__TAURI_INTERNALS__.metadata = {currentWindow:{label:"devices"}};
    const play = document.body.appendChild(document.createElement("button"));
    play.textContent = "Play together";
    play.style.cssText = "position:fixed;top:80px;left:10px;z-index:9999";
    const cover = document.body.appendChild(document.createElement("div"));
    cover.id = "game-room";
    cover.popover = "auto";
    play.setAttribute("popovertarget", cover.id);
    cover.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;background:#111";
  });
  const close = popout.getByRole("button", {name:"Close window", exact:true});
  // A native popovertarget click can run a microtask during beforetoggle.
  // Calling showPopover() from evaluate alone doesn't exercise this path.
  for (let i=0; i<2; i++) {
    await popout.getByRole("button",{name:"Play together",exact:true}).click();
    const menu = popout.locator("#game-room:popover-open");
    await menu.waitFor();
    // Even a trial click outside an auto popover can dismiss it.
    await popout.waitForFunction(() => {
      const button = document.querySelector("[data-window-close]:popover-open");
      if (!button) return false;
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    assert.equal(await menu.count(),1);
    assert.equal(await popout.locator("#fatal-overlay").count(),0);
    await popout.keyboard.press("Escape");
    await menu.waitFor({state:"detached"});
  }
  await popout.evaluate(() => {
    const cover = document.querySelector("#game-room");
    cover.popover = "manual";
    cover.showPopover();
  });
  await close.click();
  await popout.waitForFunction(()=>window.steps.includes("plugin:window|close"));
  await popout.evaluate(() => {
    const dialog = document.body.appendChild(document.createElement("dialog"));
    dialog.id = "blocking-dialog";
    dialog.showModal();
  });
  await close.click();
  await popout.waitForFunction(()=>window.steps.filter(s=>s==="plugin:window|close").length===2);
  assert.equal(await popout.locator("#blocking-dialog:modal").count(),1);
  assert.ok(await refresh.evaluate(button=>{
    const r=button.getBoundingClientRect();
    button.focus();
    return document.activeElement!==button &&
      !button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  for (const mode of ["mac", "system"]) {
    await popout.goto(page.url() + "?frame=" + mode + "#" + mode);
    await refresh.waitFor();
    assert.equal(await popout.locator(controls + " button").count(), 1);
  }
  assert.deepEqual(errors, []);
});

test("Framed popouts fill the window above and below their initial size", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  // Model the native popout title bar outside the shared shell.
  await page.evaluate(()=>{
    const shell = document.querySelector(".shell");
    shell.classList.add("with-frame");
    shell.querySelector(".topbar").style.display="none";
    const bar=document.createElement("div");
    bar.style.flex="0 0 36px";
    shell.before(bar);
  });
  for(const task of ["devices","rooms"]){
    await page.evaluate(async page => {
      const { app } = await import("/src/store.svelte.ts");
      if (page === "rooms") await app.startFleet("Test fleet");
      app.showTask({page});
    },task);
    const panel = page.locator(task==="devices" ? ".workspace > .device-map" : ".viewport.filing");
    await panel.waitFor();
    const edges = task === "rooms" ? panel.locator(".chat > aside:visible, .chat footer:visible") : panel;
    if (task === "rooms") await panel.locator(".chat footer").waitFor();
    for(const [width,height] of [[1224,560],[1600,1050],[620,635],[1246,885]]){
      await page.setViewportSize({width,height});
      // Narrow Chat shows the conversation list or the thread, wide Chat shows both.
      const visible = await edges.all();
      assert.equal(visible.length, task === "rooms" && width >= 1224 ? 2 : 1);
      for (const edge of visible) {
        const rect=await edge.boundingBox();
        assert.ok(rect && Math.abs(rect.y+rect.height-height)<2, JSON.stringify({task, rect,height}));
      }
    }
    if (process.env.AMS_SHOTS) await panel.screenshot({path:process.env.AMS_SHOTS+"/"+task+"-resized.png"});
  }
  assert.deepEqual(errors,[]);
});

test("Remote nodes fit mixed device names, offline cards and expanded KVM controls", async t => {
  const {page, errors} = await desktopDemo(t);
  page.setDefaultTimeout(6500);
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    const { demoCatalog } = await import("/src/mock.ts");
    const { nodes, capabilities } = demoCatalog();
    const labels = ["Audio booth", "Edit suite", "Graphics", "Library", "Office",
      "Operations", "Preview", "Recording room", "Studio-MacBook-Pro.local", "Studio display"];
    for (const [i,label] of labels.entries()) {
      const model = i % 3 === 1 ? "desk" : "tv";
      const id = "example" + i;
      app.catalog.nodes.push({...nodes.find(n=>n.id===model),id,label,online:i!==4});
      for (const cap of capabilities.filter(c=>c.node===model)) {
        app.catalog.capabilities.push({...cap,id:cap.id.replace(model+":",id+":"),node:id});
      }
    }
    app.showTask({page:"remote"});
  });
  await page.getByRole("button", {name:"Nodes",exact:true}).click();
  const nodes = page.locator(".detail.mini");
  const offline = page.getByRole("region", {name:"Office",exact:true});
  const more = page.locator(".section.unknown .band-toggle");
  assert.equal(await more.getAttribute("aria-expanded"),"false");
  assert.match(await more.innerText(), /Offline · 1/);
  assert.equal(await offline.count(),0);
  assert.equal(await nodes.count(),14);
  const noOverflow = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const boxes=await nodes.evaluateAll(els=>els.map(el=>{
      const {x,y,right,bottom} = el.getBoundingClientRect();
      return {x,y,right,bottom,overflow:el.scrollWidth-el.clientWidth};
    }));
    for (const [i,a] of boxes.entries()) {
      assert.ok(a.overflow<=1);
      for (const b of boxes.slice(i+1)) {
        assert.ok(a.right<=b.x || b.right<=a.x || a.bottom<=b.y || b.bottom<=a.y, JSON.stringify([a,b]));
      }
    }
  };
  await noOverflow();
  await more.click();
  assert.equal(await more.getAttribute("aria-expanded"),"true");
  assert.equal(await nodes.count(),15);
  for (const name of ["View","Control"]) assert.ok(await offline.getByRole("button",{name,exact:true}).isDisabled());
  if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS+"/remote-fleet.png"});
  assert.equal(await page.locator(".section.unknown .status-band").first().innerText(),"Online · 9");
  await page.getByRole("button", {name:"Power",exact:true}).click();
  await page.locator(".mini .controls").first().waitFor();
  for (const width of [1040,570,375]) {
    await page.setViewportSize({width,height:780});
    await noOverflow();
  }
  const search=page.getByRole("searchbox",{name:"Search remote control"});
  await more.click();
  assert.equal(await offline.count(),0);
  await search.fill("Office");
  assert.equal(await offline.count(),1);
  await search.fill("");
  assert.equal(await offline.count(),0);
  await search.fill("Studio-MacBook");
  assert.equal(await nodes.count(),1);
  await search.fill("No such computer");
  await page.getByText("Nothing matches this search.").waitFor();
  await search.fill("");
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    for (const node of app.catalog.nodes) if (["desk","example0","example1","example2"].includes(node.id)) node.online=false;
  });
  const paired=page.locator(".section.mine .band").filter({hasText:"Offline · KVM attached"});
  assert.deepEqual(await paired.locator(".node-label").allTextContents(),["Desk PC","KVM-Desk PC"]);
  assert.equal(await more.getAttribute("aria-expanded"),"false");
  assert.equal(await offline.count(),0);
  await search.fill("Office");
  assert.equal(await offline.count(),1);
  await search.fill("");
  await more.click();
  assert.equal(await more.getAttribute("aria-expanded"),"true");
  assert.equal(await offline.count(),1);
  assert.deepEqual(errors,[]);
});

test("Devices List fills the pane like Remote control and restores folds after search", async t => {
  const {page, errors} = await desktopDemo(t, {viewport:{width:1840,height:980}});
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    app.showTask({page:"devices"});
  });
  const map = page.locator(".device-map");
  const shot = async name => {
    if (process.env.AMS_SHOTS) await page.screenshot({path:process.env.AMS_SHOTS + "/" + name + ".png"});
  };
  await map.locator(".scroller .node").first().waitFor();
  await page.locator(".workspace > .drawer").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const graphCards = map.locator(".scroller .node.mine, .scroller .node.self");
  assert.ok(await graphCards.evaluateAll(nodes => new Set(nodes.map(n => n.getBoundingClientRect().left)).size >= 3));
  await shot("ams-devices-wide");
  await map.getByRole("button", {name:"List view, grouped by fleet"}).click();
  const list = map.locator(".list-scroll");
  const home = list.locator(".section.mine");
  const cards = home.locator(".node.list");
  const columns = () => cards.evaluateAll(nodes => new Set(nodes.map(n => n.getBoundingClientRect().left)).size);
  await cards.first().waitFor();
  await shot("ams-devices-list");
  assert.ok(await columns() >= 3);
  await home.locator(".section-head").click();
  assert.equal(await cards.count(), 0);
  const search = map.locator(".list-search-field");
  await search.fill("Desk PC");
  await home.locator('[data-node-id="desk"]').waitFor();
  await search.fill("");
  assert.equal(await cards.count(), 0);
  await home.locator(".section-head").click();
  await page.getByRole("button", {name:"Collapse panel", exact:true}).click();
  for (const width of [1050, 390, 320]) {
    await page.setViewportSize({width, height:844});
    await cards.first().waitFor();
    assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (width <= 390) assert.equal(await columns(), 1);
    if (width === 390) await shot("ams-devices-phone");
  }
  assert.deepEqual(errors, []);
});

test("Device claiming stays below the Devices heading and only resizes the grid or list", async t => {
  const { page, errors } = await desktopDemo(t);
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    app.showTask({ page: "devices" });
  });
  const map = page.locator(".device-map");
  const drawer = page.locator(".workspace > .drawer");
  const claim = map.locator(".device-claiming");
  const toggle = claim.locator("summary");
  await toggle.waitFor();
  await drawer.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  for (const view of ["Grid", "List"]) {
    await map.getByRole("button", { name: view + " view, grouped by fleet" }).click();
    await map.locator(view === "Grid" ? ".scroller" : ".list-view").waitFor();
    const before = await drawer.boundingBox();
    const head = await map.locator(".map-head").boundingBox();
    for (const expanded of [false, true]) {
      if (expanded) await toggle.click();
      assert.equal(await claim.locator("details").evaluate(el => el.open), expanded);
      const bar = await claim.boundingBox();
      const canvas = await map.locator(".canvas").boundingBox();
      if (view === "List") {
        const search = await map.locator(".list-search").boundingBox();
        assert.ok(search.y + search.height <= bar.y + 1);
      }
      assert.ok(bar.y >= head.y + head.height && bar.y + bar.height <= canvas.y + 1);
      assert.ok(bar.x >= canvas.x && bar.x + bar.width <= before.x);
      assert.ok(canvas.height > 0 && before.y <= head.y);
      assert.deepEqual(await drawer.boundingBox(), before);
    }
    await toggle.click();
    if (process.env.AMS_SHOTS) await page.screenshot({ path: process.env.AMS_SHOTS + "/device-claiming-" + view + ".png",
      clip: { x: 0, y: 0, width: 1320, height: 410 } });
  }
  assert.deepEqual(errors, []);
});

test("drag-to-share folds the existing graph, restores it and targets the selected fleet", async t => {
  const { page, errors, server, browser } = await desktopDemo(t);
  await page.locator('button[data-app="devices"]').click();

  const graph = page.locator(".device-map .scroller");
  const source = graph.locator('.node[data-node-id="this"]');
  const target = graph.locator('.section[data-section-key="fleet:person:alex"]');
  const unknown = graph.locator('.section.unknown .section-head');
  await unknown.click();
  await graph.evaluate(el => el.scrollTop = 100);
  const header = await target.locator(".section-head").elementHandle();
  async function drag(destination = header) {
    const box = await source.boundingBox();
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(x + 15, box.y + 5);
    await source.waitFor({ state: "hidden" });
    assert.equal(await graph.locator('.section-head[aria-expanded="true"]').count(), 0);
    assert(await header.isVisible());
    const dest = await destination.boundingBox();
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2);
    if (destination === header) await graph.locator('.section.dragover[data-section-key="fleet:person:alex"]').waitFor();
  }
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await source.waitFor();
  assert.equal(await unknown.getAttribute("aria-expanded"), "false");
  assert.equal(await graph.evaluate(el => el.scrollTop), 100);
  assert.equal(await page.getByRole("dialog").count(), 0);

  await drag(graph.locator(".section.mine .section-head"));
  assert.equal(await graph.locator(".section.dragover").count(), 0);
  assert.match(await page.locator(".ghost-tip").innerText(), /already in your fleet/i);
  await page.mouse.up();
  await source.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);

  await drag();
  await page.mouse.up();
  const share = page.getByRole("dialog");
  assert.equal(await share.getByRole("radio",{checked:true}).inputValue(), "this");
  assert.equal(await share.getByLabel("Share with").inputValue(), "alex");
  // Removing a focused control during the dialog teardown must not cause
  // the graph's delegated tooltip listener to mutate state mid-render.
  await share.getByRole("button", { name: "Close", exact: true }).click();
  await share.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  assert.equal(await page.locator("#fatal-overlay").count(), 0);
  await source.waitFor();
  assert.equal(await unknown.getAttribute("aria-expanded"), "false");
  assert.equal(await graph.evaluate(el => el.scrollTop), 100);

  await t.test("Support shortcuts go straight to the Support page", async () => {
    page.setDefaultTimeout(6000);
    await source.locator('[data-tip="Support"]').click();
    await page.locator(".support-workspace").waitFor();
    await page.getByRole("button", { name: "This Device", exact: true }).click();
    await page.getByRole("button", { name: "Device settings" }).click();
    await page.getByRole("menuitem", { name: "Support", exact: true }).click();
    await page.locator(".support-workspace").waitFor();

    // Touch uses the same visible actions as desktop. The gear is for maintenance.
    const touch = await browser.newPage({ hasTouch: true });
    touch.setDefaultTimeout(6000);
    touch.on("pageerror", error => errors.push(error.message));
    await touch.goto(server.resolvedUrls.local[0]);
    await touch.locator('button[data-app="devices"]').click();
    await touch.locator('.node[data-node-id="this"] [data-tip="Support"]').click();
    await touch.locator(".support-workspace").waitFor();
    await touch.close();
    assert.deepEqual(errors, []);
  });

  await t.test("a long name keeps its edit pencil and Help fits on a narrow phone", async () => {
    const phone = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    phone.setDefaultTimeout(6000);
    phone.on("pageerror", error => errors.push(error.message));
    await phone.goto(server.resolvedUrls.local[0]);
    await phone.locator('button[data-app="devices"]').click();
    await phone.evaluate(async () => {
      const { app } = await import("/src/store.svelte.ts");
      document.documentElement.style.setProperty("--graph-font-unit", "1.3rem");
      app.localNode.label = "Studio workstation by the window upstairs";
    });
    const edit = phone.getByRole("button", { name: /Rename Studio workstation/ });
    await edit.waitFor();
    assert.ok(await edit.evaluate(button => {
      const icon = button.querySelector("svg").getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return icon.width > 0 && icon.left >= box.left && icon.right <= box.right &&
        icon.top >= box.top && icon.bottom <= box.bottom;
    }));
    await phone.getByRole("button", { name: "Help & tips" }).tap();
    const help = phone.getByRole("dialog", { name: "AllMyStuff help" });
    await help.getByRole("button", { name: "Use a phone as a mouse" }).tap();
    await help.locator("article img").evaluate(img => img.decode());
    assert.ok(await help.evaluate(element => element.scrollWidth <= element.clientWidth));
    await help.getByRole("button", { name: "How it works" }).tap();
    await help.getByRole("heading", { name: "How your devices connect" }).waitFor();
    await phone.close();
    assert.deepEqual(errors, []);
  });

  await t.test("device cards preview unsaved appearance and restore on cancel", async t => {
    const view = await browser.newPage({ viewport: { width: 1200, height: 820 } });
    t.after(() => view.close());
    view.on("pageerror", error => errors.push(error.message));
    await view.goto(server.resolvedUrls.local[0]);
    await view.getByRole("button", { name: "This Device", exact: true }).click();
    const card = view.locator("section.identity");
    const picker = view.getByRole("dialog", { name: "Device appearance" });
    const stored = () => view.evaluate(() => JSON.parse(localStorage.getItem("ams.device-art.v1.this")));
    const machine = card.locator("button.machine");
    const original = await machine.innerHTML();
    const border = locator => locator.evaluate(el => getComputedStyle(el).borderTopColor);
    const identityBorder = await border(card);
    await machine.click();
    await picker.getByRole("button", { name: "Phone", exact: true }).click();
    assert.notEqual(await machine.innerHTML(), original);
    await picker.getByLabel("Color #26bde5", { exact: true }).click();
    await picker.getByLabel("Trim #ed569e", { exact: true }).click();
    await card.locator('.machine svg[stroke="#ed569e"] stop[stop-color="#26bde5"]').first().waitFor({ state: "attached" });
    assert.equal(await border(card), identityBorder);
    assert.equal(await stored(), null);
    await view.keyboard.press("Escape");
    await view.locator('dialog[aria-label="Device appearance"]').waitFor({ state: "detached" });
    assert.equal(await machine.innerHTML(), original);
    assert.equal(await stored(), null);

    await view.locator('button[title="Home"]').click();
    await view.locator('button[data-app="devices"]').click();
    const node = view.locator('.node[data-node-id="this"]');
    await view.addStyleTag({ content: ".node { transition: none !important; }" });
    await view.mouse.move(0, 0);
    await view.evaluate(async () => (await import("/src/store.svelte.ts")).app.selectNode(null));
    const normalBorder = await border(node);
    await node.locator("button.avatar").click();
    await picker.getByLabel("Color #26bde5", { exact: true }).click();
    assert.equal(await border(node), normalBorder);
    await picker.getByLabel("Trim #ed569e", { exact: true }).click();
    await node.locator('.avatar svg[stroke="#ed569e"]').waitFor({ state: "attached" });
    assert.equal(await border(node), normalBorder);
    assert.equal(await node.evaluate(el => el.style.getPropertyValue("--tint")), "#26bde5");
    assert.equal(await view.locator('.node:not([data-node-id="this"])[style*="#26bde5"]').count(), 0);
    await picker.getByRole("button", { name: "Done" }).click();
    await picker.waitFor({ state: "hidden" });
    assert.equal((await stored()).color, "#26bde5");
    assert.equal(await node.evaluate(el => el.style.getPropertyValue("--tint")), "#26bde5");
    await view.mouse.move(0, 0);
    assert.equal(await border(node), normalBorder);
    await node.press("Enter");
    await view.locator('.node.selected[data-node-id="this"]').waitFor();
    assert.notEqual(await border(node), normalBorder);
    assert.deepEqual(errors, []);
  });

  await t.test("Sharing and Chat offer the same fleet finder and Sharing opens the selected fleet", async t => {
    const view = await browser.newPage();
    t.after(() => view.close());
    view.on("pageerror", error => errors.push(error.message));
    await view.goto(server.resolvedUrls.local[0]);
    await view.locator('button[data-app="sharing"]').click();
    await view.locator("#ams-inline-sharing .bar").getByRole("button", { name: "Connect a fleet" }).click();
    const dialog = view.locator("dialog[open]");
    const choices = await dialog.locator(".choice strong").allTextContents();
    assert.deepEqual(choices, ["Turn on or join a mesh"]);
    await dialog.getByRole("button", { name: "Scan QR code" }).waitFor();
    await dialog.getByLabel("Their Connect Number").waitFor();
    await dialog.getByRole("button", { name: "Send request" }).waitFor();
    await dialog.getByText("Turn on or join a mesh").click();
    await dialog.getByText("Work", { exact: true }).click();
    await dialog.getByRole("button", { name: "Show fleet" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.match(await view.locator("#ams-inline-sharing .share-map .share-hub").innerText(), /Alex/);
    await view.locator('button[title="Home"]').click();
    await view.getByRole("button", {name:"Chat",exact:true}).click();
    await view.getByRole("button", { name: "Chat options" }).click();
    await view.locator(".options").getByRole("button", { name: "Connect a fleet" }).click();
    assert.deepEqual(await dialog.locator(".choice strong").allTextContents(), choices);
    await dialog.getByLabel("Their Connect Number").waitFor();
    await dialog.getByRole("button", { name: "Scan QR code" }).waitFor();
    assert.deepEqual(errors, []);
  });

  await t.test("a returning user has Chat and groups without a saved Rooms directory", async () => {
    assert.equal(await page.evaluate(() => localStorage.getItem("allmystuff.rooms.v1")), null);
    assert.equal(await graph.getByText("Legacy room").count(), 0);
    await page.locator('button[title="Home"]').click();
    await page.getByRole("button", {name:"Chat",exact:true}).click();
    await page.getByRole("button", { name: "New group", exact: true }).waitFor();
    await page.getByRole("button", { name: "Chat options" }).click();
    await page.getByRole("button", { name: "Connect a fleet" }).waitFor();
    assert.equal(await page.getByText(/Create room|Join with an ID|Manage rooms/i).count(), 0);
    await page.getByRole("button", { name: "Chat options" }).click();
    await page.evaluate(async () => {
      const { app } = await import("/src/store.svelte.ts");
      await app.startFleet("Test fleet");
    });
    await page.getByRole("button", { name: "Start Call", exact: true }).click();
    await page.getByRole("button", { name: "Minimize the call" }).click();
    await page.getByRole("button", { name: /Return to call · My devices/ }).click();
    await page.getByRole("button", { name: "End call", exact: true }).click();
    await page.locator(".room-wrap").waitFor({state:"detached"});
    assert.equal(await page.locator(".active-calls").count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("allmystuff.rooms.v1")), null);
    assert.deepEqual(errors, []);
  });
});

test("desktop Chat lists Mesh with AMS resources and shares a name-only card by default", async t => {
  const {page,errors} = await desktopDemo(t);
  page.setDefaultTimeout(7500);
  const button=name=>page.getByRole("button",{name,exact:true}).first();
  await button("Chat").click();
  await page.locator(".chat .person").first().click();
  await page.evaluate(async()=>{
    // The desktop preview normally simulates a node without encrypted Chat.
    const {inbox}=await import("/src/chat.svelte.ts");
    inbox.encryptedChat=true;
    inbox.supportsChanges=true;
  });
  await button("Send an AllMyStuff resource").click();
  const menu=page.getByRole("dialog",{name:"Send an AllMyStuff resource"});
  await menu.getByRole("button",{name:"Mesh",exact:true}).click();
  await menu.getByLabel("Mesh to share").selectOption("home-7f3a91c2x");
  assert.equal(await menu.getByLabel("Include venue settings").isChecked(),false);
  const preview=menu.locator(".mesh-picker");
  await preview.getByText("Saved venues or Public").waitFor();
  const settings=menu.getByLabel("Include venue settings");
  await settings.check();
  await preview.getByText("Public · myownmesh.com").waitFor();
  assert.equal(await menu.getByRole("alert").count(),0);
  await settings.uncheck();
  await button("Send card ↑").click();
  const card=page.getByRole("group",{name:"Mesh invitation home-7f3a91c2x"});
  await card.getByText("Saved venues or Public").waitFor();
  await card.getByText("OR:",{exact:true}).waitFor();
  await card.getByRole("button",{name:"Export Mesh"}).waitFor();
  await page.locator('button[title="Home"]').click();
  await button("Settings").click();
  await page.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Networking"}).click();
  await page.getByRole("region",{name:"Join a mesh"}).waitFor();
  assert.ok(await page.locator(".content.networking").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors, []);
});

test("App Status only signals actionable fleet updates and explains a stale click", async t => {
  const {page,errors}=await desktopDemo(t,{viewport:{width:980,height:680}});
  page.setDefaultTimeout(6000);
  const fleet=page.getByRole("button",{name:"Fleet updates",exact:true});
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    registerBrowserBackend({app_bundle_send:()=>{}});
    app.backendConnected=true;
    for (const node of app.catalog.nodes) node.claimable=false;
    const desk=app.node("desk");
    Object.assign(desk,{online:false,version:"0.6.19",summary:{os:"Windows 11"}});
    app.catalog.nodes.push(...[
      ["web","Browser","0.6.19"], ["phone","iOS 18","0.6.20"], ["blank","Linux","unknown"],
      ["current","macOS 15","v0.6.21"], ["visitor","Windows 11","0.6.19"],
    ].map(([id,os,version])=>({...desk,id,label:id,online:true,version,summary:{os}})));
    app.ownedFleet={name:"Studio",network_id:"home",is_owner:true,in_fleet:true,
      members:[app.localId,"desk","web","phone","blank","current"].map(device=>({device,role:"owner"}))};
    app.updateInfo={current_version:"0.6.21"};
    app.latestRelease="0.6.21";
  });
  await page.getByRole("button",{name:"Set up notifications"}).first().waitFor();
  assert.equal(await fleet.count(),0);
  const change=patch=>page.evaluate(async patch=>{
    const {app}=await import("/src/store.svelte.ts");
    Object.assign(app.node("desk"),patch);
  },patch);
  await change({online:true});
  await fleet.waitFor();
  await change({online:false});
  await fleet.waitFor({state:"detached"});
  await change({online:true});
  await fleet.waitFor();
  await change({version:"0.6.21"});
  await fleet.waitFor({state:"detached"});
  // A delayed window delivery can arrive after the last computer updates.
  await page.evaluate(async()=> (await import("/src/store.svelte.ts")).app.openTask("devices","fleet-updates"));
  const empty=page.getByText("No fleet updates available",{exact:true});
  await empty.waitFor();
  assert.equal(await page.locator(".update-target").count(),0);
  if (process.env.AMS_WINDOW_SHOT) await page.screenshot({path:process.env.AMS_WINDOW_SHOT+"-current.png"});
  await change({version:"0.6.20"});
  await page.locator(".update-target").waitFor();
  await change({online:false});
  await page.getByText(/No updates available right now. This computer is offline/).waitFor();
  assert.equal(await page.locator(".update-target").count(),0);
  await change({online:true,version:"0.6.21"});
  await empty.waitFor();
  await page.evaluate(async()=> (await import("/src/store.svelte.ts")).app.latestRelease=null);
  await page.getByText("Couldn’t check for fleet updates").waitFor();
  assert.equal(await empty.count(),0);
  await page.locator(".update-guide").getByRole("button",{name:"Done"}).click();
  await page.locator(".update-guide").waitFor({state:"detached"});
  assert.deepEqual(errors,[]);
});

test("App Status opens just the fleet update actions, then restores Devices", async t => {
  const {page, errors} = await desktopDemo(t, {viewport:{width:980,height:680}});
  page.setDefaultTimeout(6000);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    registerBrowserBackend({app_bundle_send:()=>{}});
    app.backendConnected=true;
    for(const node of app.catalog.nodes) node.claimable=false;
    const desk=app.node("desk");
    Object.assign(desk,{online:true,version:"0.6.19",features:["terminal"],summary:{os:"Windows 11"}});
    app.catalog.nodes.push(...["Studio Mac", "Media Server", "Travel laptop", "Office"].map((label,i)=>({
      ...desk, id:"host"+i, label, version:i>1?"0.6.21":"0.6.20", online:i!==2,
      summary:{os:["macOS 15","Ubuntu 24.04","Windows 11","Debian 12"][i]}
    })));
    app.ownedFleet={name:"Studio",network_id:"home",is_owner:true,
      members:[app.localId,"desk","host0","host1","host2","host3"].map(device=>({device,role:"owner"}))};
    app.latestRelease="0.6.21";
    window.updates=[];
    app.updateAllMyStuff=id=>window.updates.push(id);
  });
  const shot=async name=>{
    if (process.env.AMS_WINDOW_SHOT) await page.screenshot({path:process.env.AMS_WINDOW_SHOT+"-"+name+".png"});
  };
  await page.getByRole("button",{name:"Fleet updates",exact:true}).click();
  await page.locator(".update-guide").waitFor();
  const actions=page.locator(".update-target");
  assert.equal(await actions.count(),3);
  assert.deepEqual(await page.evaluate(()=>window.updates),[]);
  await shot("updates");
  const online = value => page.evaluate(async value => {
    (await import("/src/store.svelte.ts")).app.node("host0").online=value;
  },value);
  await online(false);
  assert.equal(await actions.count(),2);
  await page.getByText("Studio Mac",{exact:true}).first().waitFor();
  await online(true);
  assert.equal(await actions.count(),3);
  assert.deepEqual(await page.evaluate(()=>window.updates),[]);
  await actions.first().click();
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.node(window.updates[0]).version="0.6.21";
  });
  assert.equal(await actions.count(),2);
  await page.locator(".update-guide").getByRole("button",{name:"Done"}).click();
  await page.getByRole("button",{name:"List view",exact:false}).first().waitFor();
  assert.equal(await actions.count(),0);
  await page.evaluate(async()=> (await import("/src/store.svelte.ts")).app.openTask("terminal"));
  await page.locator(".term-card").first().waitFor();
  const colors=await page.locator(".term-card:not(.offline)").first().evaluate(card=>{
    const ink=selector=>getComputedStyle(card.querySelector(selector)).color;
    return {name:ink("strong"), prompt:ink(".term-prompt"), heading:getComputedStyle(document.querySelector(".terminals h3")).color};
  });
  assert.equal(colors.name,colors.heading);
  assert.notEqual(colors.prompt,colors.heading);
  await shot("terminal");
  await page.getByRole("searchbox",{name:"Search terminal hosts"}).fill("Media Server");
  assert.equal(await page.locator(".term-card").count(),1);
  await page.getByRole("searchbox",{name:"Search terminal hosts"}).fill("");
  await page.setViewportSize({width:390,height:844});
  await shot("terminal-phone");
  assert.equal(await page.locator(".term-card").evaluateAll(cards=>cards.some(c=>c.scrollWidth>c.clientWidth+1)),false);
  assert.deepEqual(errors, []);
});

test("An owner passkey opens only Fleet Authenticator and backup files stay in app settings",async t=>{
 const {page,errors}=await desktopDemo(t);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send("WebAuthn.enable");
 await cdp.send("WebAuthn.addVirtualAuthenticator",{options:{
   protocol:"ctap2",ctap2Version:"ctap2_1",transport:"internal",hasResidentKey:true,
   hasUserVerification:true,isUserVerified:true,hasPrf:true,automaticPresenceSimulation:true
 }});
 const url=new URL(page.url());url.hostname="localhost";
 await page.goto(url.toString());
 await page.getByRole("button",{name:"Settings",exact:true}).first().waitFor();
 page.setDefaultTimeout(7000);
 await page.evaluate(async()=>{
   const {app}=await import("/src/store.svelte.ts");
   const {desk}=await import("/src/owner-desk.svelte.ts");
   window.desk=desk;
   app.ownedFleet={...app.ownedFleet,in_fleet:true,is_owner:true,network_id:"test-passkey",members:[{device:app.localId,role:"owner",label:"Studio"}]};
   app.showTask({page:"security"});
 });
 await page.waitForFunction(()=>window.desk.library?.ready&&window.desk.library.securityScope==="test-passkey");
 const file=await page.evaluate(async()=>{
   const setup=await window.desk.prepare("482614","482614","");
   await setup.apply(setup.file);
   return setup.file;
 });
 const click=async name=>page.getByRole("button",{name,exact:true}).first().click();
 const panel=page.locator(".security:not(.settings) .mfa-block");
 const enter=async pin=>panel.getByLabel("Owner PIN",{exact:true}).fill(pin);
 await click("Owner PIN");
 await click("Unlock authenticator");
 await enter("482614");await click("Unlock");
 const toggle=panel.getByRole("switch",{name:"Unlock with a passkey"});
 await toggle.click();
 await enter("482614");await click("Confirm");
 await panel.getByText("Passkey enabled on this device.").waitFor();
 await click("Lock");await click("Unlock with passkey");
 await page.waitForFunction(()=>window.desk.passkeySession);
 await click("Show code");
 await panel.getByLabel("Rotating code").waitFor();
 await click("Hide");
 const refused=await page.evaluate(async()=>{
   const d=window.desk;
   return Promise.all([d.change(d.rules,{...d.rules,add:"allow"},""),d.prepare("123456","123456","")].map(p=>p.then(()=>false,()=>true)));
 });
 assert.deepEqual(refused,[true,true]);
 await click("Fleet PIN");
  await page.evaluate(() => Object.defineProperty(window, "showSaveFilePicker", {value:undefined}));
 await click("Screen, camera & PIN recovery");
 const settings=page.locator(".security.settings");
 await settings.getByRole("button",{name:"Choose Owner PIN file"}).waitFor();
 assert.equal(await settings.getByText("Roster approvals").count(),0);
 const upload=async contents=>settings.getByLabel("Current Owner PIN recovery file").setInputFiles({name:"backup.json",mimeType:"application/json",buffer:Buffer.from(contents)});
 const reset=async()=>{
   await settings.getByLabel("New Owner PIN").fill("234567");
   await settings.getByLabel("Confirm Owner PIN").fill("234567");
   await click("Reset Owner PIN");
 };
 await upload("{}");await reset();
 await settings.getByText(/Choose the current Owner PIN recovery/).waitFor();
 await settings.getByRole("button",{name:"Cancel",exact:true}).click();
 await upload(file);await reset();
 const next=page.waitForEvent("download");
 await click("Download Owner PIN recovery file");
 await settings.getByLabel("Choose the saved file to activate your Owner PIN").setInputFiles(await (await next).path());
 await settings.getByText(/Owner PIN changed/).waitFor();
 assert.equal(await page.evaluate(()=>window.desk.hasPasskey()),false);
 assert.deepEqual(errors,[]);
});

test("Security protects the built-in Fleet Authenticator and removes controls after a role change",async t=>{
  const {page,errors}=await desktopDemo(t,{viewport:{width:900,height:688}});
  page.setDefaultTimeout(8000);
  await page.evaluate(async()=>{
    Object.defineProperty(window, "showSaveFilePicker", {value:undefined});
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet={...app.ownedFleet,in_fleet:true,is_owner:true,network_id:"test-security",members:[{device:app.localId,role:"owner",label:"Studio"}]};
    app.showTask({page:"security"});
  });
  await page.getByRole("button",{name:"Owner PIN",exact:true}).click();
  const panel=page.locator(".security .mfa-block");
  const button=name=>panel.getByRole("button",{name,exact:true});
  const fill=(name,v)=>panel.getByLabel(name,{exact:true}).fill(v);
  await button("Set Owner PIN").click();
  await fill("New Owner PIN","482614");
  await fill("Confirm Owner PIN","482614");
  await button("Set Owner PIN").click();
  const downloading=page.waitForEvent("download");
  await button("Download Owner PIN recovery file").click();
  const saved=await downloading;
  const choose=panel.getByLabel("Choose the saved file to activate your Owner PIN");
  await choose.setInputFiles({name:"bad.json",mimeType:"application/json",buffer:Buffer.from("{}")});
  await panel.getByText(/choose the owner pin recovery file you just saved/i).waitFor();
  await choose.setInputFiles(await saved.path());
  await button("Unlock authenticator").click();
  await fill("Owner PIN","100000");
  await button("Unlock").click();
  await panel.getByText(/Check the Owner PIN/).waitFor();
  await fill("Owner PIN","482614");
  await button("Unlock").click();
  await button("Show code").click();
  await panel.getByLabel("Rotating code").waitFor();
  assert.match(await panel.getByLabel("Rotating code").textContent(),/^\d{3} \d{3}$/);
  await button("Hide").click();
  await panel.getByText("Roster approvals").click();
  assert.equal(await panel.getByLabel("Add members").inputValue(),"allow");
  assert.equal(await panel.getByLabel("Change managers").inputValue(),"approval");
  await panel.getByLabel("Remove members").selectOption("code");
  await fill("Owner PIN","482614");
  await button("Confirm").click();
  await panel.getByText("Fleet protection updated.").waitFor();
  if(process.env.AMS_WINDOW_SHOT) await page.screenshot({path:process.env.AMS_WINDOW_SHOT+"-security.png"});
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet={...app.ownedFleet,is_owner:false,members:[{device:app.localId,role:"controller"}]};
  });
  await page.getByText(/Only owner devices can change/).waitFor();
  assert.equal(await panel.getByRole("button").count(),0);
  await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet={...app.ownedFleet,is_owner:false,members:[{device:app.localId,role:"member"}]};
  });
  await panel.waitFor({state:"detached"});
  assert.deepEqual(errors,[]);
});

test("separate App Library windows follow Home downloads across close and reopen", async t => {
  const {page:home,errors}=await desktopDemo(t);
  // Substitute only the native event transport. Each window has its own AMS state.
  const connect=async(page,label)=>page.evaluate(async label=>{
    const {app}=await import("/src/store.svelte.ts");
    const {deviceLock}=await import("/src/device-lock.svelte.ts");
    const {connectLibraryWindow,libraryView}=await import("/src/library-window.svelte.ts");
    const {fleetLibrary}=await import("/src/fleet-library.svelte.ts");
    const bus=new BroadcastChannel("test-library-ipc");
    const listeners=new Map();
    bus.onmessage=({data})=>{
      if(data.target.label===label) listeners.get(data.event)?.({payload:data.payload});
    };
    window.__TAURI_INTERNALS__={
      metadata:{currentWebview:{label},currentWindow:{label}},
      transformCallback:fn=>fn,
      invoke:async(command,args)=>{
        if(command==="plugin:event|listen")listeners.set(args.event,args.handler);
        if(command==="plugin:event|emit_to")bus.postMessage(JSON.parse(JSON.stringify(args)));
      }
    };
    if(label!=="main")app.appWindow="library";
    window.collection=libraryView;
    window.owner=fleetLibrary;
    await connectLibraryWindow({ready:true,securityScope:app.fleetNetworkId??"",policy:deviceLock.policy});
  },label);
  await connect(home,"main");
  const open=async()=>{
    const page=await home.context().newPage();
    page.on("pageerror",error=>errors.push(error.stack || error.message));
    page.setDefaultTimeout(7000);
    await page.goto(home.url());
    await page.getByRole("button",{name:"Settings",exact:true}).first().waitFor();
    await connect(page,"ams-app-library-"+crypto.randomUUID().replaceAll("-",""));
    return page;
  };
  const first=await open();
  await home.evaluate(()=>{
    window.owner.jobs=[{nonce:"job",ref:"alert",title:"Studio fleet",item:{id:"studio",name:"Studio",version:"1.0.0",visibility:"public"},
      thread:"fleet",device:"peer",size:128,done:32,state:"Downloading",parts:["only in Home"]}];
  });
  await first.waitForFunction(()=>window.collection.current.jobs[0]?.done===32);
  assert.equal(await first.evaluate(()=>"parts" in window.collection.current.jobs[0]),false);
  await first.close();
  await home.evaluate(()=>{
    const job=window.owner.jobs[0];
    window.owner.jobs=[{...job,state:"Ready",done:128,entry:{app:job.item}}];
    window.owner.review=nonce=>window.owner.jobs.find(j=>j.nonce===nonce).entry;
  });
  const second=await open();
  await second.waitForFunction(()=>window.collection.current.jobs[0]?.entry===true);
  const reviewed=await second.evaluate(()=>window.collection.review("job"));
  assert.equal(reviewed.app.id,"studio");
  await second.evaluate(()=>window.collection.dismiss("job"));
  await home.waitForFunction(()=>window.owner.jobs.length===0);
  await second.waitForFunction(()=>window.collection.current.jobs.length===0);
  assert.deepEqual(errors,[]);
});

test("A manager can add a member but needs an online owner to approve manager changes and issue removal codes",async t=>{
  // Two independent browser profiles. Only the peer transport is simulated.
  const owner=await desktopDemo(t), manager=await desktopDemo(t);
  for(const [self,other,device,peer] of [[owner,manager,"studio","work"],[manager,owner,"work","studio"]]){
    self.page.setDefaultTimeout(8000);
    await self.page.exposeFunction("deliver",message=>other.page.evaluate(
      ({device,message})=>window.receiver.receive(device,"allmystuff/apps/v1",message),{device,message}));
    await self.page.evaluate(async({device,peer})=>{
      const {app}=await import("/src/store.svelte.ts");
      const {desk}=await import("/src/owner-desk.svelte.ts");
      const {createBrowserApps}=await import("/src/browser/browser-apps.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      app.localId=device;
      app.ownedFleet={...app.ownedFleet,in_fleet:true,is_owner:device==="studio",network_id:"approval-test",
        members:[{device:"studio",role:"owner",label:"Studio"},{device:"work",role:"controller",label:"Work"},{device:"guest",role:"member",label:"Guest"}]};
      app.showTask({page:"security"});
      window.desk=desk;
      const apps=window.receiver=createBrowserApps(device,(to,name,message)=>{
        if(to===peer&&message.kind==="bundle")void window.deliver(message);
        return true;
      });
      apps.reconcile("approval-test",[peer],["studio","work"],["studio"]);
      registerBrowserBackend({app_bundle_send:apps.commands.app_bundle_send,owner_answer:apps.commands.owner_answer});
    },{device,peer});
  }
  const o=owner.page,m=manager.page;
  await o.waitForFunction(()=>window.desk.library?.ready && window.desk.library.securityScope==="approval-test");
  await m.waitForFunction(()=>window.desk.library?.ready && window.desk.library.securityScope==="approval-test");
  const setup=await o.evaluate(async()=>{
    const setup=await window.desk.prepare("234567","234567","");
    window.recovery=setup.file;
    await setup.apply(setup.file);
    const current=window.desk.rules;
    await window.desk.change(current,{...current,remove:"code"},"234567");
    return window.desk.library.ownerEnvelope;
  });
  await m.evaluate(async value=>{
    const record={id:":security/owners",kind:"preference",value,deleted:false,stamp:{actor:"studio",counter:1}};
    window.receiver.receive("studio","allmystuff/apps/v1",{kind:"patch",records:[record]});
    await window.desk.library.saveOwners(value);
  },setup);
  await m.waitForFunction(async()=> (await window.receiver.commands.app_library_snapshot({scope:"approval-test"})).length===1);
  await m.evaluate(async()=>{
    await window.receiver.authorize("new-peer","admit","new");
    window.outcome=window.receiver.authorize("guest","controller","member").then(()=>"allowed",e=>String(e));
  });
  await o.getByRole("button",{name:"Owner PIN",exact:true}).click();
  const panel=o.locator(".security .mfa-block");
  await o.waitForFunction(()=>window.desk.queue.length===1);
  assert.equal(await panel.getByText("Make Guest a manager").count(),0);
  await panel.getByRole("button",{name:"Unlock authenticator"}).click();
  await panel.getByLabel("Owner PIN",{exact:true}).fill("234567");
  await panel.getByRole("button",{name:"Unlock",exact:true}).click();
  await panel.getByText("Make Guest a manager").waitFor();
  await panel.getByText("Manage devices").click();
  await panel.getByRole("button",{name:/Requested by.*Work/}).waitFor();
  await panel.getByRole("button",{name:/Affected device.*Guest/}).waitFor();
  if(process.env.AMS_WINDOW_SHOT)await panel.screenshot({path:process.env.AMS_WINDOW_SHOT+"-request.png"});
  await panel.getByRole("button",{name:"Approve",exact:true}).click();
  await m.waitForFunction(()=>!window.desk.queue.length);
  assert.equal(await m.evaluate(()=>window.outcome),"allowed");
  const code=await o.evaluate(async()=>{
    await window.desk.show("234567");
    return window.desk.view.digits;
  });
  await m.evaluate(()=>{
    window.outcome=window.receiver.authorize("guest","remove","member").then(()=>"allowed",e=>String(e));
  });
  const request=m.getByRole("dialog",{name:"Fleet approval"});
  await request.getByLabel("6-digit code").fill(code);
  await request.getByRole("button",{name:"Approve"}).click();
  await request.waitFor({state:"detached"});
  assert.equal(await m.evaluate(()=>window.outcome),"allowed");
  assert.equal(await o.evaluate(()=>window.desk.view.digits),"");
  // A registered manager can self-confirm only the action selected by an owner.
  const publishRules=async()=>{
    const value=await o.evaluate(()=>window.desk.library.ownerEnvelope);
    await m.evaluate(async value=>{
      const record={id:":security/owners",kind:"preference",value,deleted:false,stamp:{actor:"studio",counter:JSON.parse(value.body).version}};
      window.receiver.receive("studio","allmystuff/apps/v1",{kind:"patch",records:[record]});
      await window.desk.library.saveOwners(value);
    },value);
    await m.waitForFunction(async body=>(await window.receiver.commands.app_library_snapshot({scope:"approval-test"}))[0].value.body===body,value.body);
  };
  await o.evaluate(async()=>{
    const p=window.desk.rules;
    await window.desk.change(p,{...p,add:"manager"},"234567");
  });
  await publishRules();
  const attempt=()=>m.evaluate(()=>window.receiver.authorize("new-peer","admit","new").then(()=>"allowed",e=>String(e)));
  assert.match(await attempt(),/Register a Manager PIN/);
  await m.getByRole("button",{name:"Manager PIN",exact:true}).click();
  const managerPanel=m.locator(".security .mfa-block");
  await managerPanel.getByRole("button",{name:"Register Manager PIN"}).click();
  await managerPanel.getByLabel("New Manager PIN").fill("824963");
  await managerPanel.getByLabel("Confirm Manager PIN").fill("824963");
  await managerPanel.getByRole("button",{name:"Request registration"}).click();
  await o.waitForFunction(()=>window.desk.queue.some(r=>r.manager));
  await o.evaluate(()=>window.desk.unlock("234567"));
  await panel.getByText("Register Manager PIN for Work").waitFor();
  await panel.getByRole("button",{name:"Approve",exact:true}).click();
  await o.waitForFunction(()=>!!window.desk.rules.manager_keys?.work);
  await publishRules();
  await managerPanel.getByText(/Registered on this device/).waitFor();
  for(let i=0;i<2;i++){
    const pending=attempt();
    if(!i){
      await request.getByLabel("Manager PIN").fill("333333");
      await request.getByRole("button",{name:"Approve",exact:true}).click();
      await request.getByText("Check the Manager PIN.").waitFor();
    }
    await request.getByLabel("Manager PIN").fill("824963");
    await request.getByRole("button",{name:"Approve",exact:true}).click();
    assert.equal(await pending,"allowed");
    await request.waitFor({state:"detached"});
  }
  assert.equal(await o.evaluate(()=>window.desk.queue.length),0);
  const feed=o.getByRole("region",{name:"Owner security activity"});
  await feed.getByRole("button",{name:/Security activity/}).click();
  await feed.getByText("Manager PIN check failed",{exact:true}).waitFor();
  assert.equal(await feed.getByText("Manager PIN confirmed",{exact:true}).count(),2);
  assert.equal(await m.getByRole("region",{name:"Owner security activity"}).count(),0);
  assert.ok(await o.evaluate(async()=>{
    const {activity}=await import("/src/security-activity.svelte.ts");
    const rows=activity.rows(),size=rows.length;
    const packet=JSON.stringify([{id:crypto.randomUUID(),at:Date.now(),kind:"ownerReset"}]);
    activity.receive("approval-test","work","owner/activity",packet,true);
    activity.receive("approval-test","guest","owner/activity",packet,true);
    activity.receive("other-fleet","work","owner/activity",packet,true);
    return size===activity.rows().length && !JSON.stringify(rows).match(/824963|333333|234567|nonce|signature|secret|payload/);
  }));
  await feed.getByRole("button",{name:"Alerts"}).click();
  await feed.getByRole("switch",{name:"Approval decisions"}).uncheck();
  await feed.getByRole("button",{name:/Security activity/}).click();
  assert.match(await m.evaluate(()=>window.receiver.authorize("guest","owner","member").then(()=>"allowed",e=>String(e))),/owner device/);
  await o.evaluate(async()=>{
    const p=window.desk.rules;
    await window.desk.change(p,{...p,manager_keys:{}},"234567");
  });
  await publishRules();
  assert.match(await attempt(),/Register a Manager PIN/);
  // Only after the test roster makes the second device an owner can it
  // use the shared PIN and request enrollment.
  assert.ok(await m.evaluate(()=>window.desk.enroll("234567").then(()=>false,()=>true)));
  for(const page of [o,m])await page.evaluate(async()=>{
    const {app}=await import("/src/store.svelte.ts");
    app.ownedFleet={...app.ownedFleet,is_owner:true,
      members:app.ownedFleet.members.map(member=>member.device==="work"?{...member,role:"owner"}:member)};
  });
  const pull=async()=>{
    await m.evaluate(()=>window.receiver.commands.app_bundle_send({scope:"approval-test",peer:"studio",packet:{kind:"owner/get-pin",body:window.desk.rules.pin}}));
    await m.waitForFunction(()=>!!localStorage.getItem(window.desk.wrapName(window.desk.rules)));
    await m.evaluate(async()=>{await window.desk.current(window.desk.rules)});
  };
  await pull();
  await o.evaluate(()=>window.desk.unlock("234567"));
  await m.evaluate(()=>window.desk.enroll("234567"));
  await panel.getByText("Enroll owner device Work").waitFor();
  assert.equal(await o.evaluate(()=>!!window.desk.rules.keys.work),false);
  await panel.getByRole("button",{name:"Approve",exact:true}).click();
  await o.waitForFunction(()=>!!window.desk.rules.keys.work);
  assert.equal(await o.evaluate(()=>window.desk.rules.keys.work.code),false);
  const sync=async()=>m.evaluate(value=>window.desk.library.saveOwners(value),await o.evaluate(()=>window.desk.library.ownerEnvelope));
  await sync();
  await m.evaluate(async()=>{await window.desk.unlock("234567");window.desk.lock()});
  await o.evaluate(async()=>{
    const reset=await window.desk.prepare("556677","556677",window.recovery,true);
    await reset.apply(reset.file);
  });
  await sync();
  await pull();
  await m.waitForFunction(async()=> (await import("/src/security-activity.svelte.ts")).activity.rows().some(r=>r.source==="studio"&&r.kind==="ownerReset"));
  assert.ok(await m.evaluate(()=>window.desk.unlock("234567").then(()=>false,()=>true)));
  await m.evaluate(()=>window.desk.unlock("556677"));
  assert.ok(await m.evaluate(()=>window.desk.unlocked));
  assert.ok(await o.evaluate(()=>window.desk.prepare("123789","123789",window.recovery,true).then(()=>false,()=>true)));
  assert.deepEqual([...owner.errors,...manager.errors],[]);
});
