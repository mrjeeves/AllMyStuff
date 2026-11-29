export const kvmPowerActions = [
  { action: "wake", label: "Wake", detail: "Send a Shift key press" },
  { action: "short", label: "Short press", detail: "Pulse the power button" },
  { action: "long", label: "Long press", detail: "Hold power for 12 seconds" },
  { action: "reset", label: "Reset", detail: "Pulse the reset line" },
] as const;
