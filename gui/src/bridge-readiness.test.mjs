import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ configFile: false, cacheDir: "node_modules/.vite-bridge-test",
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null } });
after(() => vite.close());
const { bridgeNetwork, connectedBridgePeer, bridgeStatus, bridgeSigner, canConfirmMove } = await vite.ssrLoadModule("/src/bridge-readiness.ts");

const host = (id, version = "0.5.9") => ({ id, label: id, version, online: true });
const source = host("laptop"), other = host("signer"), target = host("desktop","0.5.10");
const link = { id: "link", contact: { peer: other.id, fleet: "fleet" }, device_access: true };
const signer = { id: other.id, label: "Office", signer: true, role: "owner", fixed: false };
const legacy = { home: link.contact, devices: [signer] };

test("each participating host must support moving, including the other fleet's signer", () => {
  const three = [source,other,target];
  assert.ok(canConfirmMove(...three,false,false));
  for (let i=0; i<3; i++) {
    for (const patch of [{ version: "0.5.8" },{ online: false }]) {
      const changed = three.map((h,j) => i === j ? { ...h, ...patch } : h);
      assert.equal(canConfirmMove(...changed,false,false),false);
    }
  }
  assert.equal(canConfirmMove(source,other,undefined,false,false),false);
  assert.equal(canConfirmMove(source,other,source,false,false),false);
  assert.equal(bridgeStatus(host("legacy","v0.5.8")),"update");
  assert.equal(bridgeStatus(host("stable","0.5.10")),"ready");
  assert.equal(bridgeStatus(host("unknown","dev")),"unknown");
  assert.equal(bridgeStatus(host("malformed",{})),"unknown");
});

test("a verified 0.5.8 roster identifies a hidden signer without inventing its version", () => {
  const result = bridgeSigner(link,legacy);
  assert.equal(result.label,"Office");
  assert.equal(result.version,undefined);
  assert.equal(result.legacy,true);
  assert.equal(result.canConnect,true);
  const hidden = { ...other, version: undefined };
  assert.equal(canConfirmMove(source,hidden,target,false,result.legacy),false);
  assert.equal(canConfirmMove({...source,version:undefined},other,target,true,false),false);
  const newer = bridgeSigner(link,{ ...legacy, devices:[{...signer, device_access:true}] });
  assert.equal(newer.legacy,false);
  assert.ok(canConfirmMove(source,hidden,target,false,newer.legacy));
  assert.equal(bridgeSigner(link,{...legacy,host_version:"0.5.10"}).version,"0.5.10");
});

test("no managed update from roster-only grants, hardware, or a different signer", () => {
  for (const device_access of [false,undefined])
    assert.equal(bridgeSigner({...link,device_access},legacy).canConnect,false);
  assert.equal(bridgeSigner(link,{...legacy,device_access:false}).canConnect,false);
  for (const patch of [{device_access:false},{fixed:true},{role:"available"}])
    assert.equal(bridgeSigner(link,{...legacy,devices:[{...signer,...patch}]}).canConnect,false);
  for (const patch of [{peer:"different"},{fleet:"different"}])
    assert.throws(()=>bridgeSigner(link,{...legacy,home:{...legacy.home,...patch}}));
  assert.throws(()=>bridgeSigner(link,{...legacy,devices:[{...signer,id:"same-label"}]}));
});

test("private bridge status is scoped to the current handoff and pinned peer", () => {
  const original = {...link, id:"original"};
  assert.equal(bridgeNetwork(original), "ams-mgr-y9P_VnjBeDRFFZcrW5wlDqRGO0K_FD9x");
  assert.equal(bridgeNetwork({...original,pin:{epoch:"moved"}}), "ams-mgr-pS8-GnHcl8XXnKhrq_x_FJoGLbEUzHFE");
  for (const state of [{moving:{}},{bridge:"off"},{bridge:"deleted"}]) {
    assert.equal(bridgeNetwork({...link,...state}), undefined);
  }
  const peer = {device_id:"signer-AB12C",status:"active"};
  assert.ok(connectedBridgePeer(link,[peer]));
  assert.ok(connectedBridgePeer(link,[{...peer,status:"shelved"}]));
  assert.ok(!connectedBridgePeer(link,[{...peer,status:"sighted"},{...peer,device_id:"other"}]));
});
