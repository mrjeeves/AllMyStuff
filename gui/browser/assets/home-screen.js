// Listen before the browser runtime loads. The native prompt can only be
// consumed once and must be opened directly from a user gesture.
const help = document.getElementById("home-screen");
const install = document.getElementById("install-now");
const apple = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 2);
const mobile = apple || navigator.userAgentData?.mobile || /Android/i.test(navigator.userAgent);
const desktopInstall = "onbeforeinstallprompt" in window || /Macintosh.*Version.*Safari/.test(navigator.userAgent);
export const canInstall = !!help && (mobile || desktopInstall);
let pending;

if (canInstall) {
  window.addEventListener("beforeinstallprompt", event => {
    if (typeof event.prompt !== "function") return;
    if (mobile) event.preventDefault();
    pending = event;
    // Some browsers only make the offer after that first tap.
    if (help.open) install.hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    pending = undefined;
    help.close();
  });
}

install?.addEventListener("click", addToHomeScreen);
help?.addEventListener("keydown", event => event.stopPropagation());

export async function addToHomeScreen() {
  if (pending) {
    install.hidden = true;
    help.close();
    const offer = pending;
    pending = undefined;
    try {
      await offer.prompt();
      return;
    } catch {
      // The browser may have withdrawn the offer since the page opened.
    }
  }
  if (!mobile) document.getElementById("home-screen-title").textContent = "Install the web app";
  document.getElementById(apple ? "apple-steps" : mobile ? "browser-steps" : "desktop-steps").hidden = false;
  help.showModal();
}
