// The graph asks the native fleet settings provider for verified navigation
// targets. Receiving a shortcut never grants permissions to a device.
export const fleetControlsKey = Symbol("fleet controls");
export type FleetRole = "owner" | "manager" | "member";
export type FleetControl = {
  fleet: string;
  roles: ReadonlyMap<string, FleetRole>;
  open: () => void;
};
export type VisibleFleet = { key: string; ids: string[] };
export type FleetControls = (visible: () => VisibleFleet[]) => () => ReadonlyMap<string, FleetControl>;

// Direct connections hide the remote fleet ID. Match their actual signed
// device IDs. A mesh profile alone, or a matching display name, is insufficient.
export function verifiedControls(visible: VisibleFleet[], controls: FleetControl[]) {
  const result = new Map<string, FleetControl>();
  for (const group of visible) {
    if (group.key === "mine" || group.key === "unknown") continue;
    const matches = controls.filter(c =>
      (!group.key.startsWith("fleet:id:") || group.key === "fleet:id:" + c.fleet) &&
      group.ids.some(id => c.roles.has(id)));
    const first = matches[0];
    if (first && matches.every(c => c.fleet === first.fleet)) result.set(group.key, first);
  }
  return result;
}
