import { browserMeshConfig as config } from "../../src/browser/browser-mesh.mjs";
export { joinBrowserMesh } from "../../src/browser/browser-mesh.mjs";

// No public STUN/TURN or alternate venues during the experiment.
export const browserMeshConfig = (...args) => ({ ...config(...args), iceServers: [] });
