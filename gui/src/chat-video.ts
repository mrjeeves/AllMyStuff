import types from "../../node/src/chat-video-types.json" with { type: "json" };

// Keep the Media tab, file icons and both attachment readers in sync.
export function videoMime(name: string): string {
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  return ext && Object.hasOwn(types, ext) ? types[ext as keyof typeof types] : "";
}
