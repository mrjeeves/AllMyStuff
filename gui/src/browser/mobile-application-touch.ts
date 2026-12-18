import { makeTouchMouse, type ViewTransform } from "../console-touch";
import type { InputAction } from "../types";

// The console and Toolbox use different routes. Reuse the console gestures but
// keep zoom local to the fitted application image, outside the resize pipeline.
export function mobileApplicationTouch(
  stage: HTMLElement, canvas: HTMLCanvasElement, active: () => boolean,
  positioned: () => boolean, send: (action: InputAction) => void,
) {
  let view: ViewTransform = { scale: 1, x: 0, y: 0 };
  let x = 0.5, y = 0.5;
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  function setView(next: ViewTransform) {
    const scale = clamp(next.scale, 1, 8);
    const mx = Math.max(0, (canvas.clientWidth * scale - stage.clientWidth) / 2);
    const my = Math.max(0, (canvas.clientHeight * scale - stage.clientHeight) / 2);
    view = { scale, x: clamp(next.x, -mx, mx), y: clamp(next.y, -my, my) };
    stage.style.setProperty("--app-touch-view", scale === 1 ? "none" :
      `translate(${view.x}px, ${view.y}px) scale(${scale})`);
  }
  return makeTouchMouse({
    active,
    view: () => view,
    setView,
    viewCenter() {
      const r = stage.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    moveBy(dx, dy) {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      x = clamp(x + dx / box.width, 0, 1);
      y = clamp(y + dy / box.height, 0, 1);
      send({ kind: "mouse_move", x, y });
      if (view.scale > 1) {
        setView({ scale: view.scale, x: (0.5 - x) * box.width, y: (0.5 - y) * box.height });
      }
    },
    button(button, down) {
      if (positioned()) send({ kind: "mouse_button", button, down, position: [x, y] });
      else {
        if (down) send({ kind: "mouse_move", x, y });
        send({ kind: "mouse_button", button, down });
      }
    },
    wheel: (dx, dy) => send({ kind: "wheel", dx, dy }),
  });
}
