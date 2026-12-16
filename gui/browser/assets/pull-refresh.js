// The app scrolls inside Tasks and Devices, so the document never overscrolls.
// A downward scroll can preview the gesture, but only a fresh pull starting
// at the top of a workspace can reload it. Leave drags and nested lists alone.
export function enablePullRefresh(root) {
  const stage = root.querySelector("main.stage");
  if (!stage || !document.documentElement.classList.contains("is-mobile")) return;

  const hint = document.createElement("div");
  hint.className = "pull-refresh";
  hint.setAttribute("role", "status");
  hint.hidden = true;
  stage.append(hint);

  const threshold = 108;
  let start;
  let refresh;

  function cancel() {
    start = undefined;
    root.removeEventListener("touchmove", move);
    if (!refresh) {
      hint.hidden = true;
      hint.textContent = "";
      hint.classList.remove("loading", "ready", "preview", "scrolling");
    }
  }

  function begin(event) {
    if (start) cancel();
    if (refresh || event.touches.length !== 1 || event.defaultPrevented ||
        (window.visualViewport?.scale ?? 1) > 1.01) return;
    const target = event.target;
    if (!(target instanceof Element) ||
        target.closest("input, textarea, select, [contenteditable], [draggable=true], [role=slider], [role=dialog], [role=menu], canvas, video")) return;

    const panel = stage.querySelector(".tasks > .viewport, .canvas .list-scroll");
    if (!panel) return;
    if (!target.closest(".browser-topbar")) {
      if (!panel.contains(target)) return;
      for (let el = target; el && el !== panel; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (el.scrollTop > 0 || style.touchAction === "none" ||
            (/^(auto|scroll)$/.test(style.overflowY) && el.scrollHeight > el.clientHeight)) return;
      }
    }

    const point = event.touches[0];
    hint.style.setProperty("--pull-top", stage.getBoundingClientRect().top + "px");
    const preview = panel.scrollTop > 0;
    start = { x: point.clientX, y: point.clientY, id: point.identifier, panel, preview, pulling: false };
    // Only an eligible gesture needs a non-passive listener.
    root.addEventListener("touchmove", move, { passive: preview });
  }

  function distance(point) {
    const dy = point.clientY - start.y;
    const dx = Math.abs(point.clientX - start.x);
    return dy > dx * 1.25 ? dy : 0;
  }

  function move(event) {
    const point = event.touches[0];
    if (event.touches.length !== 1 || point.identifier !== start.id ||
        !start.panel.isConnected || event.defaultPrevented) return cancel();
    const dy = distance(point);
    if (!dy) return cancel();
    if (start.preview) {
      // Never steal the scroll, even if momentum takes it all the way to the top.
      hint.hidden = dy < threshold / 2;
      if (hint.hidden) return;
      const scrolling = start.panel.scrollTop > 0;
      const label = scrolling ? "Pull at the top to refresh" : "Pull again to refresh";
      hint.classList.toggle("scrolling", scrolling);
      if (hint.textContent !== label) hint.textContent = label;
      hint.classList.add("preview");
      hint.style.setProperty("--pull", 1);
      return;
    }
    if (start.panel.scrollTop > 0) return cancel();
    if (dy < 12 && !start.pulling) return;
    if (event.cancelable) event.preventDefault();
    start.pulling = true;
    const ready = dy >= threshold;
    const label = ready ? "Release to refresh" : "Pull to refresh";
    if (hint.textContent !== label) hint.textContent = label;
    hint.classList.toggle("ready", ready);
    hint.style.setProperty("--pull", Math.min(1, dy / threshold));
    hint.hidden = false;
  }

  async function end(event) {
    if (!start) return;
    const point = event.changedTouches[0];
    const release = start.pulling && hint.classList.contains("ready") && !event.touches.length && point?.identifier === start.id &&
      start.panel.isConnected && start.panel.scrollTop <= 0 && distance(point) >= threshold;
    if (start.pulling && event.cancelable) event.preventDefault();
    if (!release) return cancel();

    const request = new AbortController();
    refresh = request;
    cancel();
    hint.textContent = "Refreshing…";
    hint.classList.add("loading");
    const timeout = setTimeout(() => request.abort(), 15000);
    try {
      await refreshAssets(request.signal);
      if (refresh === request) location.reload();
    } catch {
      if (refresh !== request) return;
      request.abort();
      hint.textContent = "Couldn’t refresh. Try again.";
      hint.classList.remove("loading", "ready", "preview", "scrolling");
      setTimeout(() => {
        if (refresh !== request) return;
        refresh = undefined;
        cancel();
      }, 1800);
    } finally {
      clearTimeout(timeout);
    }
  }

  root.addEventListener("touchstart", begin, { passive: true });
  root.addEventListener("touchend", end, { passive: false });
  root.addEventListener("touchcancel", cancel, { passive: true });
  window.addEventListener("pagehide", () => {
    refresh?.abort();
    refresh = undefined;
    cancel();
  });
}

// Reload alone can reuse a cached bundle until the Pages cache lifetime expires.
// Revalidate stable URLs first. Hashed chunks already change URL on each build.
async function refreshAssets(signal) {
  const files = [
    "assets/browser-app.js", "assets/home-screen.js", "assets/pull-refresh.js",
    "assets/home-screen.css", "assets/pull-refresh.css",
    "app/runtime/ams-app.js", "app/runtime/ams-app.css", "app/runtime/ams-browser.js",
    "app/runtime/ams-chat-v2.js", "app/runtime/ams-chat-v2_bg.wasm",
    "app/runtime/ams-browser-core.js", "app/runtime/ams-browser-core_bg.wasm",
  ];
  await Promise.all(files.map(async file => {
    const response = await fetch(new URL(file, document.baseURI), { cache: "no-cache", signal });
    // An update may have removed a file. Let the new page decide what it needs.
    if (response.status === 404) return;
    if (!response.ok) throw new Error(file);
    // Drain the response before navigating so a changed file reaches the HTTP cache.
    await response.body?.pipeTo(new WritableStream());
  }));
}
