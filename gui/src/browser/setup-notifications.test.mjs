import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("the Alerts step always offers an enabled exit while the phone or PC is busy",async t=>{
  const storage=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  const win=globalThis.window;
  let server;
  t.after(async()=>{
    await server?.close();
    if (win===undefined) delete globalThis.window;
    else globalThis.window=win;
    if (storage) Object.defineProperty(globalThis,"localStorage",storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:()=>null}});
  globalThis.window={location:{search:""},PushManager:{}};
  Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:{}});
  t.after(()=>delete navigator.serviceWorker);
  server=await createServer({optimizeDeps:{noDiscovery:true},server:{middlewareMode:true,hmr:false,watch:null}});
  const {render}=await server.ssrLoadModule("svelte/server");
  const {app}=await server.ssrLoadModule("/src/store.svelte.ts");
  const {notifications}=await server.ssrLoadModule("/src/notifications.svelte.ts");
  const {browserPush}=await server.ssrLoadModule("/src/browser/browser-push.svelte.ts");
  const {default:Alerts}=await server.ssrLoadModule("/src/ui/tasks/SetupNotifications.svelte");
  app.ownedFleet={network_id:"home",members:[]};
  for(const permission of ["default","granted"]){
    notifications.permission=permission;
    notifications.busy=permission==="default";
    browserPush.state.busy=!notifications.busy;
    const {body}=render(Alerts,{props:{finish(){}}});
    assert.match(body,/<button\b[^>]*\bdisabled\b[^>]*>.*Connecting/s);
    assert.match(body,/<button\b(?![^>]*\bdisabled\b)[^>]*>Not now<\/button>/);
  }
});
