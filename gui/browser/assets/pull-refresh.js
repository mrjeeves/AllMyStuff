// The app scrolls inside Tasks and Devices, so the document never overscrolls.
// Reload on a fresh pull from a title bar or the top of a workspace.
// Leave drags, ordinary scrolling and nested lists alone.
export function enablePullRefresh(root, reloadBrowserApp) {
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
  // A long press can become a Home drag after touchstart. Re-check on
  // move and release, including a non-cancelable WebKit touch sequence.
  const moving = () => !!root.querySelector("[data-home-moving]");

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
    if (refresh || moving() || event.touches.length !== 1 || event.defaultPrevented ||
        (window.visualViewport?.scale ?? 1) > 1.01) return;
    const target = event.target;
    if (!(target instanceof Element) ||
        target.closest("input, textarea, select, [contenteditable], [draggable=true], [role=slider], dialog, [role=dialog], [role=menu], .flyout, canvas, video")) return;

    // Fixed title bars are independent of the scroll position of the list
    // below them. They also work for a canvas with no scrollable panel.
    const header = target.closest(".browser-topbar, [data-pull-refresh]");
    const panel = header ?? stage.querySelector(".tasks > .viewport, .canvas .list-scroll");
    if (!panel) return;
    if (!header) {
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
    if (!start || moving() || event.touches.length !== 1 || point.identifier !== start.id ||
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
    if (moving() || event.defaultPrevented) return cancel();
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
      await reloadBrowserApp(request.signal);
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
