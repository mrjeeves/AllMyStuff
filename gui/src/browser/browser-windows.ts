import { consoleVideoLayoutKey } from "../device-presence";

export type WebVideo = {
  cap: string; title: string; peer: string; popup: Window | null; parent?: string; mobileApp?: boolean;
  route: string; control: string | null; support: boolean; close: (closeApp?: boolean) => void;
};

type Bounds = { x: number; y: number; w: number; h: number; maximized?: boolean; fullscreen?: boolean };
type Display = { availLeft: number; availTop: number; availWidth: number; availHeight: number };
// Window moves don't reliably emit resize. Take a final normal frame
// immediately before the user switches the popup to fullscreen.
const layouts = new WeakMap<Window, { fullscreen: boolean; remember: () => void }>();

export function rememberViewerFrame(win: Window) {
  layouts.get(win)?.remember();
}

export function viewerWantsFullscreen(win: Window) {
  return layouts.get(win)?.fullscreen === true;
}

function containsCenter(screen: Display, bounds: Bounds) {
  const x = bounds.x + bounds.w / 2, y = bounds.y + bounds.h / 2;
  return x >= screen.availLeft && x < screen.availLeft + screen.availWidth &&
    y >= screen.availTop && y < screen.availTop + screen.availHeight;
}

// Browsers can clamp window.open to the opener's screen. Only ask for
// multi-screen placement if a user actually moved this source off it.
async function restoreDisplay(win: Window, saved: Bounds) {
  const host = window as Window & { getScreenDetails?: () => Promise<{ screens: Display[] }> };
  const current = win.screen as Screen & Partial<Display> & { isExtended?: boolean };
  const { screenX, screenY } = win;
  try {
    let screen: Display | undefined;
    if (current.availLeft != null && current.availTop != null) {
      const here = current as Display;
      if (containsCenter(here, saved)) screen = here;
      else if (current.isExtended && host.getScreenDetails) {
        const { screens } = await host.getScreenDetails();
        if (win.closed || win.screenX !== screenX || win.screenY !== screenY) return;
        screen = screens.find(s => containsCenter(s, saved));
        if (screen && !saved.maximized) win.moveTo(saved.x, saved.y);
      }
    }
    // The web has no maximize command. Fit the outer frame to the work area.
    if (saved.maximized && screen && !win.document.fullscreenElement) {
      win.moveTo(screen.availLeft, screen.availTop);
      win.resizeTo(screen.availWidth, screen.availHeight);
    }
  } catch { /* Permission denied or display removed. Keep the visible popup. */ }
}

// Open from the click. No second app initialization, identity or signaling connection.
export function reserveViewer(identity: string, source: string, title: string) {
  const prefix = "ams.viewer." + identity + ".";
  const key = prefix + consoleVideoLayoutKey(source);
  let saved: Bounds | undefined;
  try {
    const frame: Bounds = JSON.parse(localStorage.getItem(key) ?? localStorage.getItem(prefix + source) ?? "{}");
    if ([frame.x, frame.y, frame.w, frame.h].every(Number.isFinite) && frame.w >= 220 && frame.h >= 140) {
      saved = frame;
    }
  } catch { /* Session storage is optional. */ }
  const bounds = saved ? `width=${saved.w},height=${saved.h},left=${saved.x},top=${saved.y}` : "width=1040,height=700";
  const win = window.open("", "_blank", "popup," + bounds);
  if (!win) return null;
  win.document.title = title;
  win.document.documentElement.className = document.documentElement.className;
  win.document.documentElement.style.cssText = document.documentElement.style.cssText;
  for (const el of document.querySelectorAll('style,link[rel="stylesheet"]')) {
    win.document.head.appendChild(el.cloneNode(true));
  }
  win.document.body.style.cssText = "margin:0;background:#080812";
  if (saved) void restoreDisplay(win, saved);
  let timer: number | undefined;
  const remember = (): void => {
    win.clearTimeout(timer);
    if (!win.innerWidth || !win.innerHeight) return;
    // Never replace the windowed frame with the fullscreen rectangle.
    if (!win.document.fullscreenElement || !saved) {
      saved = {
        x: win.screenX, y: win.screenY, w: win.innerWidth, h: win.innerHeight,
        maximized: win.screen.availWidth > 0 && win.screen.availHeight > 0 &&
          Math.abs(win.outerWidth - win.screen.availWidth) <= 16 &&
          Math.abs(win.outerHeight - win.screen.availHeight) <= 16,
      };
    }
    saved.fullscreen = layout.fullscreen;
    try { localStorage.setItem(key, JSON.stringify(saved)); }
    catch { /* Private profile */ }
  };
  const layout = { fullscreen: saved?.fullscreen === true, remember };
  layouts.set(win, layout);
  win.document.addEventListener("fullscreenchange", () => {
    layout.fullscreen = !!win.document.fullscreenElement;
    remember();
  });
  win.addEventListener("resize", () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(remember, 200);
  });
  win.addEventListener("pagehide", remember, { once: true });
  win.addEventListener("blur", remember);
  return win;
}
