import { enablePullRefresh } from "./pull-refresh.js";
import { addToHomeScreen, canInstall } from "./home-screen.js";

async function start() {
  const { mountBrowserApp } = await import("../app/runtime/ams-app.js");
  const nativeStyles = document.createElement("link");
  nativeStyles.rel = "stylesheet";
  nativeStyles.href = new URL("../app/runtime/ams-app.css", import.meta.url);
  const startupStyle = document.querySelector('link[href="assets/app-start.css"]');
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
    startupStyle.remove();
    document.getElementById("startup").remove();
    root.hidden = false;
    enablePullRefresh(root);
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
    location.reload();
  });
  status.append(retry);
  console.warn("AllMyStuff browser app is unavailable", error);
}
