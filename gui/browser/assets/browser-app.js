import { enablePullRefresh } from "./pull-refresh.js?build=__AMS_BUILD__";
import { addToHomeScreen, canInstall } from "./home-screen.js?build=__AMS_BUILD__";

function offlineSetup() {
  const status = document.getElementById("offline-status");
  const retry = document.getElementById("offline-retry");
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const appRoot = new URL("../app/", import.meta.url);
  let running = false;
  function show(ready) {
    document.documentElement.dataset.amsOffline = ready ? "ready" : "incomplete";
    status.textContent = ready ? "Ready offline on this device." :
      "Offline setup hasn’t finished. Check your connection and available storage.";
    retry.hidden = ready;
    const notice = document.getElementById("offline-notice");
    notice.hidden = !standalone || ready;
    notice.onclick = () => { notice.hidden = true; void check(); };
  }
  async function check() {
    if (running) return;
    running = true;
    document.documentElement.dataset.amsOffline = "checking";
    retry.hidden = true;
    status.textContent = "Preparing for offline use…";
    let timer, port;
    try {
      let reg = await navigator.serviceWorker.getRegistration(appRoot.href);
      // An installed PWA must still launch if registration update cannot reach the server.
      if (reg?.scope !== appRoot.href || !reg.active || navigator.onLine) {
        try {
          reg = await navigator.serviceWorker.register(new URL("notifications-sw.js",appRoot),
            {scope:appRoot.href,updateViaCache:"none"});
        } catch (error) {
          if (reg?.scope !== appRoot.href || !reg.active) throw error;
        }
      }
      const worker = reg.installing ?? reg.waiting ?? reg.active;
      if (!worker) throw Error();
      const {port1,port2} = new MessageChannel();
      port = port1;
      const result = await new Promise((resolve,reject)=>{
        timer = setTimeout(reject,90000);
        port1.onmessage = e => resolve(e.data);
        worker.addEventListener("statechange",()=>{
          if (worker.state==="redundant") reject();
        });
        worker.postMessage("ams-check-offline",[port2]);
      });
      if (result.build === "__AMS_BUILD__") show(result.ready);
      else { show(false); if (navigator.onLine) await reg.update(); }
      if (standalone && result.ready) void navigator.storage?.persist?.().catch(()=>{});
    } catch { show(false); }
    finally { clearTimeout(timer); port?.close(); running=false; }
  }
  retry.addEventListener("click",check);
  navigator.serviceWorker.addEventListener("controllerchange",check);
  window.addEventListener("online",check);
  window.addEventListener("appinstalled",check);
  void check();
}

async function start() {
  // Use the same app-scope worker as notifications even without a push grant.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    offlineSetup();
  }
  // An installed app may still have a pre-updater HTML page cached. Match
  // the WASM and version display to the loader that actually ran.
  document.documentElement.dataset.amsBuild = "__AMS_BUILD__";
  const { mountBrowserApp, reloadBrowserApp } = await import("../app/runtime/ams-app.js?build=__AMS_BUILD__");
  const nativeStyles = document.createElement("link");
  nativeStyles.rel = "stylesheet";
  nativeStyles.href = new URL("../app/runtime/ams-app.css?build=__AMS_BUILD__", import.meta.url);
  const startupStyle = document.querySelector('link[href^="assets/app-start.css"]');
  const stylesReady = new Promise((resolve, reject) => {
    nativeStyles.addEventListener("load", resolve, { once: true });
    nativeStyles.addEventListener("error", reject, { once: true });
  });
  document.head.append(nativeStyles);

  const root = Object.assign(document.createElement("div"), { id: "app", hidden: true });
  document.body.append(root);
  try {
    await stylesReady;
    document.title = "AllMyStuff";
    await mountBrowserApp(root, {
      downloadUrl: "https://allmystuff.works/download/",
      addToHomeScreen: canInstall ? addToHomeScreen : undefined,
    });
    startupStyle?.remove();
    document.getElementById("startup").remove();
    root.hidden = false;
    enablePullRefresh(root, reloadBrowserApp);
  } catch (error) {
    nativeStyles.remove();
    root.remove();
    throw error;
  }
}

// Only the production site needs a redirect. Localhost previews keep their origin.
if (location.protocol === "http:" && location.hostname === "allmystuff.works") {
  const secure = new URL(location.href);
  secure.protocol = "https:";
  location.replace(secure);
} else {
  await start().catch(showError);
}

function showError(error) {
  const status = document.querySelector("#startup [role=status]");
  status.textContent = "The browser app couldn’t start. Check your connection and allow site storage, then try again. ";
  const retry = document.createElement("a");
  retry.href = location.href;
  retry.textContent = "Try again";
  retry.addEventListener("click", event => {
    event.preventDefault();
    const url = new URL(location.href);
    url.searchParams.set("ams-refresh", Date.now());
    location.replace(url);
  });
  status.append(retry);
  console.warn("AllMyStuff browser app is unavailable", error);
}
