export type WebVideo = {
  cap: string; title: string; peer: string; popup: Window | null; parent?: string;
  route: string; control: string | null; support: boolean; close: (closeApp?: boolean) => void;
};

// Open from the click. No second app initialization, identity or signaling connection.
export function reserveViewer(identity: string, source: string, title: string) {
  const key = "ams.viewer." + identity + "." + source;
  let bounds = "width=1040,height=700";
  try {
    const { x, y, w, h } = JSON.parse(localStorage.getItem(key) ?? "{}");
    if ([x, y, w, h].every(Number.isFinite) && w >= 220 && h >= 140) {
      bounds = `width=${w},height=${h},left=${x},top=${y}`;
    }
  } catch { /* Session storage is optional. */ }
  const win = window.open("", "_blank", "popup," + bounds);
  if (!win) return null;
  win.document.title = title;
  win.document.documentElement.className = document.documentElement.className;
  win.document.documentElement.style.cssText = document.documentElement.style.cssText;
  for (const el of document.querySelectorAll('style,link[rel="stylesheet"]')) {
    win.document.head.appendChild(el.cloneNode(true));
  }
  win.document.body.style.cssText = "margin:0;background:#080812";
  const remember = () => {
    if (!win.innerWidth || win.document.fullscreenElement) return;
    try { localStorage.setItem(key, JSON.stringify({ x: win.screenX, y: win.screenY, w: win.innerWidth, h: win.innerHeight })); }
    catch { /* Private profile */ }
  };
  win.addEventListener("pagehide", remember, { once: true });
  win.addEventListener("blur", remember);
  return win;
}
