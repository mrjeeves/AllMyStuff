export type ChatColors = Partial<Record<"sent" | "received" | "background", string>>;

// Local app preferences can also come from a different window or an older build.
export function readChatColors(value: unknown): ChatColors {
  const colors: ChatColors = {};
  if (value && typeof value === "object") {
    for (const key of ["sent", "received", "background"] as const) {
      const color = (value as ChatColors)[key];
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) colors[key] = color.toLowerCase();
    }
  }
  return colors;
}

// Compare contrast with black and white using linear sRGB luminance.
export function chatInk(hex: string) {
  const channel = (offset: number) => {
    const n = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
  };
  const light = .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5);
  return (light + .05) / .05 > 1.05 / (light + .05) ? "black" : "white";
}

// Shared by the conversation and its settings preview. Only validated colors enter CSS.
export function chatColorStyle(colors: ChatColors) {
  const { sent, received, background } = readChatColors(colors);
  return [
    `--chat-sent:${sent ?? "linear-gradient(112deg,#b21870,#a12685)"}`,
    `--chat-sent-ink:${sent ? chatInk(sent) : "white"}`,
    `--chat-received:${received ?? "var(--surface-2)"}`,
    `--chat-received-ink:${received ? chatInk(received) : "var(--ink)"}`,
    background && `--chat-background:${background}`,
    "--chat-caption:var(--chat-on-background,var(--ink-soft))",
    background && `--chat-on-background:${chatInk(background)}`,
  ].filter(Boolean).join(";");
}
