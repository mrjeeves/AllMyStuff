// A separate entry point for an installed page. Keep the AMS desktop,
// browser workspace, persistent device identity and Chat out of this boot.
import { mount } from "svelte";
import { readApp, readInstallation, maxPackage } from "./fleet-apps";
import PhonePlayer from "./ui/tasks/PhonePlayer.svelte";

let install: Event | undefined;
const save = (event: Event) => {
  event.preventDefault();
  install = event;
};
window.addEventListener("beforeinstallprompt", save);

async function boot() {
  const response = await fetch("./app.amsapp", { credentials: "omit" });
  if (!response.ok) throw Error("Could not load this app.");
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxPackage) throw Error("App too large.");
  const app = readApp(JSON.parse(text));
  if (!app.page || app.visibility !== "public" || app.id !== document.querySelector<HTMLMetaElement>('meta[name="page-id"]')?.content)
    throw Error("This address requires the published page.");
  const record = readInstallation({ app, mode: app.network.supported[0], source: "copy" });
  const target = document.getElementById("player")!;
  target.replaceChildren();
  mount(PhonePlayer, { target, props: { record, install } });
  // The worker only caches this installation's static files. A failed cache
  // must never turn an otherwise usable online page into a setup screen.
  if ("serviceWorker" in navigator)
    void navigator.serviceWorker.register("./worker.js", {scope:"./"}).catch(()=>{});
}

boot().catch(() => {
  document.getElementById("player")!.textContent = "Couldn’t open this app. Check your connection and reopen the original link.";
}).finally(() => window.removeEventListener("beforeinstallprompt",save));
