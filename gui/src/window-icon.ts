import { mount, unmount } from "svelte";
import AppIcon from "./ui/tasks/AppIcon.svelte";

// Reuse the actual launcher glyph and palette. Only bundled SVGs are
// serialized here. Imported images take the validated static PNG path.
export async function windowIcon(id: string) {
  const edge = 64;
  const target = document.createElement("div");
  const component = mount(AppIcon, { target, props: { id, size: edge } });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = edge;
    const context = canvas.getContext("2d");
    if (!context) throw Error("No icon canvas.");
    context.beginPath();
    context.roundRect(0, 0, edge, edge, edge * 0.24);
    context.clip();
    const custom = target.querySelector("img");
    if (custom) {
      await custom.decode();
      context.drawImage(custom, 0, 0, edge, edge);
    } else {
      const tile = target.querySelector("span")!;
      const svg = tile.querySelector("svg")!;
      const colors = tile.style.backgroundImage.match(/rgb\([^)]+\)|#[a-f0-9]{6}/gi);
      const gradient = context.createLinearGradient(10, 0, 54, edge);
      gradient.addColorStop(0, colors?.[0] ?? "#6371ee");
      gradient.addColorStop(1, colors?.[1] ?? "#4736ac");
      context.fillStyle = gradient;
      context.fillRect(0, 0, edge, edge);
      const size = Number(svg.getAttribute("width")) || edge * 0.74;
      svg.style.color = "white";
      svg.setAttribute("width", String(edge * 2));
      svg.setAttribute("height", String(edge * 2));
      const image = new Image();
      image.src =
        "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      const inset = (edge - size) / 2;
      context.drawImage(image, inset, inset, size, size);
    }
    return new Uint8Array(context.getImageData(0, 0, edge, edge).data.buffer);
  } finally {
    await unmount(component);
  }
}

export async function applyWindowIcon(id: string, current: () => boolean) {
  const { invoke } = await import("@tauri-apps/api/core");
  const pixels = await windowIcon(id);
  if (current()) await invoke("set_app_window_icon", pixels);
}
