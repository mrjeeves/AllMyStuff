import { enablePullRefresh } from "./pull-refresh.js?build=__AMS_BUILD__";
import { addToHomeScreen, canInstall } from "./home-screen.js?build=__AMS_BUILD__";

async function start() {
  // Use the same app-scope worker as notifications even without a push grant.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    void navigator.serviceWorker.register(new URL("../app/notifications-sw.js", import.meta.url),
      { scope: new URL("../app/", import.meta.url).href }).catch(() => {});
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
