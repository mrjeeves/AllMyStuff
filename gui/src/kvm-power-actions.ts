import type { KvmPowerControl } from "./types";

const wake = { action: "wake", icon: "⌨", label: "Wake", detail: "Send a Shift key press" } as const;
const atxActions = [
  wake,
  { action: "short", icon: "⏻", label: "Short press", detail: "Pulse the power button" },
  { action: "long", icon: "⏻", label: "Long press", detail: "Hold power for 12 seconds" },
  { action: "reset", icon: "↻", label: "Reset", detail: "Pulse the reset line" },
] as const;
const fingerRobot = { action: "finger-robot", icon: "⏻", label: "Finger Robot", detail: "Open controls in the KVM web UI" } as const;

export type KvmPowerAction = typeof atxActions[number]["action"] | typeof fingerRobot.action;

export function kvmPowerActions(control?: KvmPowerControl) {
  if (control === "finger_robot") return [wake, fingerRobot] as const;
  if (control === "unknown") return [wake] as const;
  return atxActions;
}
