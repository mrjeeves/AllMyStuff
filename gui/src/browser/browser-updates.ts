// The browser release channel is the deployed launch page. A desktop tag
// may be newer, or two web builds may have the same package version.
export function runningBuild() {
  return typeof document === "undefined" ? "" : document.documentElement.dataset.amsBuild ?? "";
}

export function readBuild(html: string) {
  const stamp = /<meta name="ams-build" content="((\d+\.\d+\.\d+(?:-[\w.-]+)?)\+[a-f0-9]{16})">/.exec(html);
  if (!stamp) throw new Error("Couldn’t verify the browser update. Try again later.");
  return { id: stamp[1], version: stamp[2] };
}

export async function checkBrowserBuild(signal?: AbortSignal) {
  const url = new URL("app/", document.baseURI);
  url.searchParams.set("ams-refresh", String(Date.now()));
  const reply = await fetch(url, { cache: "no-store", redirect: "error", signal });
  if (!reply.ok) throw new Error("Couldn’t reach the browser app. Check your connection.");
  return readBuild(await reply.text());
}

export async function reloadBrowserApp(signal?: AbortSignal) {
  // Don't discard a working session on a failed check or a captive portal.
  await checkBrowserBuild(signal);
  if (signal?.aborted) return;
  const url = new URL(location.href);
  url.searchParams.set("ams-refresh", String(Date.now()));
  location.replace(url);
}

export function watchBrowserBuild(check: () => void) {
  const url = new URL(location.href);
  if (url.searchParams.has("ams-refresh")) {
    url.searchParams.delete("ams-refresh");
    history.replaceState(history.state, "", url);
  }
  let last = 0;
  const resume = () => {
    if (document.hidden || Date.now() - last < 60_000) return;
    last = Date.now();
    check();
  };
  // Home Screen apps can resume the same document for days.
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  setInterval(resume, 60 * 60_000);
  resume();
}

// Vite's chunks are already content-addressed. wasm-bindgen's glue and
// binary have stable filenames, so give both the launch page's cache key.
export async function loadBinding<T extends { default(options: { module_or_path: URL }): Promise<unknown> }>(
  script: URL,
): Promise<T> {
  const binary = new URL(script.href.replace(/\.js$/, "_bg.wasm"));
  const build = runningBuild();
  if (build) script.search = binary.search = "?build=" + build;
  const module: T = await import(/* @vite-ignore */ script.href);
  await module.default({ module_or_path: binary });
  return module;
}
