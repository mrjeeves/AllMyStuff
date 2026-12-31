export type FleetRole = "owner" | "manager" | "member" | "limited";
export type FleetControl = {
  fleet: string;
  roles: ReadonlyMap<string, FleetRole>;
  name?: string;
  labels?: ReadonlyMap<string,string>;
  open: () => void;
  devices?: ReadonlySet<string>;
  kvmHosts?: ReadonlyMap<string, string>;
  attach?: (device:string, target:string) => Promise<void>;
  connect?: (device:string) => Promise<void>;
  meshes?: (device:string,key?:string,enabled?:boolean,edit?:import("./tauri").MeshEdit) => Promise<import("./tauri").DeviceMesh[]>;
};
export type VisibleFleet = { key: string; ids: string[] };

// Direct connections hide the remote fleet ID. Match their actual signed
// device IDs. A mesh profile alone, or a matching display name, is insufficient.
export function verifiedControls(visible: VisibleFleet[], controls: FleetControl[]) {
  const result = new Map<string, FleetControl>();
  for (const group of visible) {
    if (group.key === "mine" || group.key === "unknown") continue;
    const matches = controls.filter(c =>
      (!group.key.startsWith("fleet:id:") || group.key === "fleet:id:" + c.fleet) &&
      group.ids.some(id => c.roles.has(id)));
    const first = matches.find(c => c.connect) ?? matches[0];
    if (first && matches.every(c => c.fleet === first.fleet)) result.set(group.key, first);
  }
  return result;
}

// Group membership by itself is insufficient. Verify the individual ID too.
export function controlForDevice(control: FleetControl | undefined, id: string, host?: string) {
  if (!control?.connect || !control.roles.has(id) || !control.devices?.has(id)) return;
  // A shortcut on a PC also needs its verified binding. Direct appliance access stands alone.
  if (host !== undefined && (!host || host === id || !control.devices.has(host) ||
    control.kvmHosts?.get(id) !== host)) return;
  return control;
}
