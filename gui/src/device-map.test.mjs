import { deviceTotals } from "./types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { browserProduct, consoleChannels, deviceCategory, systemLabel, actionBar, actionLabels, cardTargets, defaultArt, iconGroups, readAppearance } from "./device-map.ts";
import { controlForDevice, verifiedControls } from "./fleet-controls.ts";
import { deviceBands, fleetGrid } from "./fleet-grid.ts";

test("the action strip is a prefix of permitted actions, regardless of width", () => {
  const order = ["palette", "chat", "share", "remote", "power", "wifi", "sites", "link", "terminal",
    "support", "drives", "media", "files", "meshes", "update", "refresh", "restartApp", "restartDevice", "forget"];
  assert.deepEqual(Object.keys(actionLabels), order);
  for (const touch of [false, true]) {
    for (const disabled of [[], ["palette"], ["chat","share"], ["palette","chat","share","remote","media","power","wifi","link"], ["drives","support","terminal"]]) {
      const access = Object.fromEntries([...order].reverse().map(k => [k, !disabled.includes(k)]));
      const permitted = order.filter(k => access[k]);
      let last = 0;
      for (let w = 32; w < 660; w += 0.75) {
        const { visible, overflow } = actionBar(access, w, touch);
        assert.deepEqual(visible.concat(overflow), permitted);
        assert.ok(visible.length >= last);
        assert.ok(visible.length * 24 - 2 <= w);
        if (touch) assert.deepEqual(visible, []);
        last = visible.length;
      }
      assert.equal(last, touch ? 0 : permitted.length);
    }
  }
});

test("Devices always wraps the complete action set and reserves its gear for maintenance", () => {
  for (const width of [0,100,300,800]) for (const touch of [true,false]) {
    const bar=actionBar(actionLabels,width,touch,true);
    assert.deepEqual(bar.overflow,["refresh","forget"]);
    assert.deepEqual(bar.visible,Object.keys(actionLabels).filter(key=>!bar.overflow.includes(key)));
  }
});

test("computer and KVM keep separate destinations across the card and its gear", () => {
  const pc = { palette:false, chat:false, share:false, forget:true, restartDevice:true, restartApp:true, files:true, terminal:true,
    support:true, drives:true, sites:true, remote:true, wifi:false, link:false };
  const targets = cardTargets("pc","kvm",pc,false);
  assert.equal(targets.remote,"pc");
  assert.equal(targets.drives,"pc");
  assert.equal(targets.support,"pc");
  assert.equal(targets.files,"pc");
  assert.equal(targets.media,"kvm");
  assert.equal(targets.power,"kvm");
  const bar = actionBar(targets,70,false);
  assert.deepEqual(bar.visible,["remote","power","sites"]);
  assert.deepEqual(bar.overflow,["terminal","support","drives","media","files","refresh","restartApp","restartDevice","forget"]);
  assert.equal(actionBar(targets,69,false).overflow[0],"sites");
  assert.deepEqual(actionBar(targets,800,true).overflow, [...bar.visible,...bar.overflow]);
  const contact = cardTargets("pc","kvm",{...pc,chat:true,share:true},true);
  assert.deepEqual(actionBar(contact,70,false).visible,["chat","share","remote"]);
  assert.equal(contact.chat,"pc");
  assert.equal(contact.share,"pc");
  assert.equal(contact.remote,"kvm");
  const offline = cardTargets("pc","kvm",pc,true);
  assert.equal(offline.remote,"kvm");
  assert.equal(offline.drives,"pc");
  assert.equal(offline.support,"pc");
  const none = cardTargets("pc",null,pc,false);
  assert.ok(!none.media && !none.power);
  const kvm = cardTargets("kvm","kvm",{palette:true,remote:true,wifi:true,sites:true,link:true,forget:true},false);
  assert.deepEqual(actionBar(kvm,118,false).visible,["palette","remote","power","wifi","sites"]);
  assert.deepEqual(actionBar(kvm,118,false).overflow,["link","media","refresh","forget"]);
});

test("a managed KVM can be reached directly with no PC online or attached", () => {
  const appliance = { fleet:"studio", roles:new Map([["kvm","member"]]), connect:async()=>{},
    devices:new Set(["kvm"]), kvmHosts:new Map([["kvm",""]]) };
  assert.equal(controlForDevice(appliance,"kvm"),appliance);
  assert.equal(controlForDevice(appliance,"kvm","pc"),undefined);
  assert.equal(controlForDevice({...appliance,devices:new Set()},"kvm"),undefined);
  assert.equal(controlForDevice({...appliance,connect:undefined},"kvm"),undefined);
});

test("only individually verified devices and matching KVM bindings can request manager access", () => {
  const roster = { fleet:"studio", roles:new Map([["pc","member"],["kvm","member"],["other","member"]]) };
  const control = { ...roster, connect:async()=>{}, devices:new Set(["pc","kvm","other"]),
    kvmHosts:new Map([["kvm","pc"]]) };
  const visible = [{key:"fleet:id:studio",ids:["pc","kvm","spoof"]}];
  assert.equal(verifiedControls(visible,[roster,control]).get(visible[0].key),control);
  assert.equal(controlForDevice(roster,"pc"),undefined);
  assert.equal(controlForDevice(control,"pc"),control);
  assert.equal(controlForDevice(control,"kvm","pc"),control);
  assert.equal(controlForDevice(control,"spoof"),undefined);
  for (const invalid of ["","other","kvm"]) assert.equal(controlForDevice(control,"kvm",invalid),undefined);
  for (const granted of [["kvm"],["pc"]]) {
    assert.equal(controlForDevice({...control,devices:new Set(granted)},"kvm","pc"),undefined);
  }
});

test("appearance presets, trim, and safe fallback for stale or invalid preferences", () => {
  const icons = Object.values(iconGroups).map(group => Object.keys(group));
  assert.equal(icons.length, 6);
  assert.equal(new Set(icons.flat()).size, 30);
  for (const group of icons) {
    assert.equal(group.length, 5);
    for (const icon of group) {
      const art = {icon, color:"#664400", trim:"#facade"};
      assert.deepEqual(readAppearance(JSON.stringify(art)), art);
    }
  }
  for (const raw of [null, "bad", "{}", '{"icon":"toString"}', '{"icon":"removed"}']) {
    assert.equal(readAppearance(raw), undefined);
  }
  assert.deepEqual(readAppearance('{"icon":"phone","color":"url(x)","trim":"#abcdef"}'),
    {icon:"phone",color:undefined,trim:undefined});
  assert.equal(defaultArt("Laptop", true).icon, "kvm");
  assert.equal(defaultArt("File Server", false).icon, "server");
  assert.equal(defaultArt("MacBook Air", false).icon, "laptop");
});

test("fleet status rows keep KVM hosts visible and fold every nonempty Offline section", () => {
  const rows = ["self", "box", "kvm", "one", "two", "three", "four"].map(id => ({id}));
  const grid = (items, expanded = []) => fleetGrid([{ key:"home", label:"Home", rows:items }], {
    width: 540, cardWidth: 160, minHeight: 110, heights:new Map(), top: 0, headerHeight: 40, statusHeight: 30,
    online: n => ["self", "kvm"].includes(n.id), attachedTo: n => n.id === "kvm" ? "box" : undefined,
    hasKvm: n => n.id === "box", expandedOffline:new Set(expanded),
  });
  const folded = grid(rows);
  assert.deepEqual(folded.sections[0].bands.map(b => [b.label,b.count,b.collapsed]), [
    ["Online",1,false], ["Offline · KVM attached",2,false], ["Offline",4,true],
  ]);
  assert.deepEqual(folded.placed.map(p => p.node.id), ["self","box","kvm"]);
  assert.equal(folded.sections[0].online, 2); // KVM is still online.
  assert.equal(folded.placed[1].top, folded.placed[2].top);
  assert.ok(folded.placed[2].x > folded.placed[1].x);
  for (const count of [1, 2, 3]) {
    const items = rows.slice(0, 3 + count);
    const section = grid(items).sections[0];
    assert.equal(section.bands[2].count, count);
    assert.equal(section.bands[2].collapsed, true);
    assert.equal(grid(items, ["home"]).placed.length, items.length);
  }
  const onlyOffline = grid([{id:"one"}]);
  assert.equal(onlyOffline.placed.length, 0);
  assert.equal(onlyOffline.sections[0].bands[0].collapsible, true);
  assert.equal(grid(rows.slice(0,1)).sections[0].bands.length, 1);
  const open = grid(rows, ["home"]);
  assert.equal(open.placed.length, rows.length);
  assert.ok(open.height > folded.height);
  assert.ok(open.placed.every(p => p.top + 110 <= open.sections[0].h));
});

test("opening an all-offline fleet's cards leaves other fleets folded", () => {
  const groups = ["home", "studio"].map(key => ({ key, label: key, rows: [{ id: key }] }));
  const { sections, placed } = fleetGrid(groups, {
    width: 540, cardWidth: 160, minHeight: 110, heights: new Map(), top: 0,
    headerHeight: 40, statusHeight: 30, online: () => false, expandedOffline: new Set(["studio"]),
  });
  assert.deepEqual(sections.map(section => section.bands[0].collapsed), [true, false]);
  assert.deepEqual(placed.map(p => p.node.id), ["studio"]);
});

test("offline KVM pairs wrap together and use the right column whenever two cards fit", () => {
  const rows = ["k2", "k1", "pc1", "pc2", "backup"].map(id => ({ id }));
  const links = { k1: "pc1", k2: "pc2", backup: "pc1" };
  const options = {
    online: n => n.id === "k1", attachedTo: n => links[n.id],
    cardWidth: 160, minHeight: 100, heights: new Map([["k1", 130], ["pc2", 260]]),
    headerHeight: 40, top: 0, statusHeight: 30,
  };
  const groups = [{ key: "mine", label: "Home", rows }];
  const list = deviceBands(rows, options);
  assert.deepEqual(list[0].hosts.flat().map(n => n.id), ["pc1", "k1", "backup", "pc2", "k2"]);
  // The first two-column layout starts at 2 * 160 + 12 gap + 56 margins.
  for (const width of [280, 387, 388, 560, 732, 1110]) {
    const { placed, sections } = fleetGrid(groups, { ...options, width });
    assert.equal(placed.length, rows.length);
    assert.equal(sections[0].bands.length, 1);
    assert.equal(sections[0].online, 1);
    const find = id => placed.find(p => p.node.id === id);
    for (const [kvm, pc] of [["k1", "pc1"], ["k2", "pc2"]]) {
      const host = find(pc), control = find(kvm);
      if (width >= 388) {
        assert.equal(host.top, control.top);
        assert.ok(Math.abs(control.x - host.x - host.width - 12) < 1e-6);
      } else {
        assert.equal(host.x, control.x);
        assert.equal(control.top, host.top + (options.heights.get(pc) ?? 100) + 12);
      }
    }
    assert.equal(find("backup").x, find("k1").x);
    assert.equal(find("backup").top, find("k1").top + 130 + 12);
    if (width < 732) assert.ok(find("pc2").top > find("backup").top + 100);
    else assert.equal(find("pc2").top, find("pc1").top);
    assert.ok(find("pc2").top + 260 < sections[0].h);
  }
});

test("KVMs stay in their own fleet and return to normal bands when a host reconnects", () => {
  const host = { id: "pc", online: false }, kvm = { id: "kvm", online: true };
  const options = { online: n => n.online, hasKvm: n => n === host,
    attachedTo: n => n === kvm ? host.id : undefined };
  const bands = rows => deviceBands(rows, options).map(b => [b.label, b.hosts.flat().map(n => n.id)]);
  assert.deepEqual(bands([kvm]), [["Online", ["kvm"]]]);
  assert.deepEqual(bands([host]), [["Offline · KVM attached", ["pc"]]]);
  assert.deepEqual(bands([kvm, host]), [["Offline · KVM attached", ["pc", "kvm"]]]);
  host.online = true;
  assert.deepEqual(bands([host, kvm]), [["Online", ["pc", "kvm"]]]);
  kvm.online = false;
  assert.deepEqual(bands([host, kvm]), [["Online", ["pc"]], ["Offline", ["kvm"]]]);
});

test("owners lead the fleet and its hosts keep their KVMs across resizes", () => {
  const groups = [
    { key:"mine", label:"Home", rows:["kvm","pc","self","second","third","second-kvm","tablet"].map(id=>({id})) },
    { key:"studio", label:"Studio", rows:[{id:"orphan"}] },
    { key:"work", label:"Work", rows:[{id:"A"},{id:"B"}] },
  ];
  const links = { kvm:"pc", "second-kvm":"pc", orphan:"pc", A:"B", B:"A" };
  const options = {
    isOwner:n=>n.id==="self", attachedTo:n=>links[n.id], online:n=>n.id==="pc", cardWidth:166,
    minHeight:114, heights:new Map([["pc",276],["A",331]]), headerHeight:46, top:16,
  };
  for (const width of [260,383,595,654,947,1532]) {
    const { sections, placed } = fleetGrid(groups, {...options,width});
    assert.equal(placed[0].node.id,"self");
    assert.equal(placed[0].x, width/2);
    assert.equal(sections[0].online,1);
    assert.equal(new Set(placed.map(p=>p.node.id)).size,10);
    const find = id => placed.find(p=>p.node.id===id);
    assert.equal(find("pc").x,find("kvm").x);
    assert.ok(find("pc").top + 276 < find("kvm").top);
    assert.ok(find("kvm").top < find("second-kvm").top);
    for (const [index, p] of placed.entries()) {
      const frame = sections[groups.findIndex(g=>g.rows.includes(p.node))];
      assert.ok(p.x-p.width/2 > frame.x && p.x+p.width/2 < frame.x+frame.w);
      assert.ok(p.top >= frame.y+options.headerHeight && 2*p.y-p.top < frame.y+frame.h);
      for (const q of placed.slice(index+1)) {
        assert.ok(Math.abs(p.x-q.x) > (p.width+q.width)/2 || 2*p.y-p.top < q.top || 2*q.y-q.top < p.top);
      }
    }
    const folded = fleetGrid(groups,{...options,width,collapsed:new Set(["mine"])});
    assert.equal(folded.placed.length,3);
    assert.equal(folded.sections[0].h,46);
  }
});

test("small fleets pack across the graph and share targets wrap with the pane", () => {
  const groups = ["A", "B", "C", "D"].map(key => ({ key, label: key, rows: [{id:key}] }));
  const layout = (width, collapsed) => fleetGrid(groups, {
    width, cardWidth:160, minHeight:100, headerHeight:42, top:16, heights:new Map([["B", 237]]), collapsed,
  });
  const wide = layout(1160);
  assert.equal(new Set(wide.sections.map(s => s.y)).size, 1);
  const medium = layout(910);
  assert.equal(medium.sections[2].y, 16);
  assert.ok(medium.sections[3].y > medium.sections[1].y + medium.sections[1].h);
  for (const width of [350, 600, 910, 1160]) {
    const folded = layout(width, new Set(groups.map(g => g.key)));
    assert.equal(folded.placed.length, 0);
    for (const [i, s] of folded.sections.entries()) {
      assert.ok(s.x >= 16 && s.x + s.w <= width - 16 + 1e-6);
      const prev = folded.sections[i-1];
      assert.ok(!prev || prev.x + prev.w < s.x || prev.y + prev.h < s.y);
    }
  }
});

test("co-owners share a row, managers and this machine stay among members", () => {
  const rows = ["member","manager","owner1","self","owner2"].map(id => ({ id }));
  const group = { key:"mine", label:"My fleet", rows };
  const options = {width:730, cardWidth:162, minHeight:115, headerHeight:44, top:16, heights:new Map(),
    isOwner:n => n.id.startsWith("owner")};
  const grid = fleetGrid([group], options);
  const card = id => grid.placed.find(p => p.node.id === id);
  assert.equal(card("owner1").top,card("owner2").top);
  assert.equal(card("owner1").x+card("owner2").x,options.width);
  assert.ok(card("member").top > card("owner1").top);
  assert.equal(card("member").top,card("manager").top);
  assert.equal(card("member").top,card("self").top);
  const flat = fleetGrid([group], {...options,width:1000,isOwner:()=>false});
  assert.equal(new Set(flat.placed.map(p=>p.top)).size,1);
});

test("fleet gears follow verified membership, never a name, untrusted advert or ambiguous group", () => {
  const a = { fleet: "a", roles: new Map([["one","owner"],["two","manager"]]) };
  const b = { fleet: "b", roles: new Map([["three","owner"]]) };
  const groups = [
    { key: "mine", ids: ["two"] }, { key: "unknown", ids: ["two"] },
    { key: "fleet:id:a", ids: ["spoof"] }, { key: "fleet:id:b", ids: ["two"] },
    { key: "direct:shared", ids: ["one","three"] },
    { key: "direct:linked", ids: ["two"] }, { key: "fleet:id:c", ids: ["three"] },
  ];
  assert.deepEqual([...verifiedControls(groups,[a,b])], [["direct:linked",a]]);
  assert.deepEqual([...verifiedControls([{key:"fleet:id:b",ids:["three"]}], [a,b])], [["fleet:id:b",b]]);
  assert.equal(verifiedControls(groups, []).size, 0);
});

test("browser form factor can travel without a user agent and overrides a nickname", () => {
  for (const [ua,platform,touches,product] of [
    ["iPhone Mobile", "iPhone", 5, "Phone"], ["Macintosh", "MacIntel", 5, "Tablet"],
    ["Android Mobile", "Linux", 5, "Phone"], ["Android", "Linux", 5, "Tablet"],
    ["Windows", "Win32", 0, "Browser"],
  ]) {
    assert.equal(browserProduct({ userAgent:ua, platform, maxTouchPoints:touches }), product);
    assert.equal(deviceCategory("Browser", product, "Office"), product === "Browser" ? "Browsers" : "Phones");
  }
  assert.equal(deviceCategory("Browser", "", "My phone"), "Phones");
  assert.equal(deviceCategory("windows 11", "", "Phone repair"), "Computers");
  assert.equal(systemLabel("windows 11 (26300)"), "Windows 11 (26300)");
  assert.equal(systemLabel("macOS"), "macOS");
});

test("video-free sessions advertise only the channels available to this viewer", () => {
  assert.equal(consoleChannels({control:false,audio:false,clipboard:false}), "");
  assert.equal(consoleChannels({control:true,audio:false,clipboard:true}), "Mouse & keyboard · Clipboard");
});

test("Overview and Devices count every card even when offline devices lose their AMS marker", () => {
  const self = {kind:"this",online:false};
  const devices = [self, {app:true,online:true,kvm:{}}, {app:true,online:false}, {online:true,app:false}];
  assert.deepEqual(deviceTotals(devices, true), {online:3, total:4});
  assert.deepEqual(deviceTotals([self], false), {online:0, total:1});
  const cards = [self, ...Array.from({length:23}, (_,i)=>({app:i<11, online:i<11}))];
  assert.deepEqual(deviceTotals(cards, true), {online:12, total:24});
  cards[15].app = true;
  assert.equal(deviceTotals(cards, true).total, 24);
});
