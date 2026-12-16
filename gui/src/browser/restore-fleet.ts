import type { Credential, FleetBindings, Verdict } from "./browser-fleet";

// At startup there is no trusted baseline. Verify every stored event before
// saving canonical repairs through the live roster's revision and retry path.
export async function restoreBrowserFleet(
  credential: Credential,
  protocol: Pick<FleetBindings, "network" | "verify">,
  save: (next: Credential, repair: boolean) => Promise<void>,
): Promise<Verdict | undefined> {
  if (!credential.key || !credential.proof) return;
  const stored = JSON.stringify(credential.proof);
  const verified = protocol.verify(protocol.network(credential.key), credential.owner, undefined, stored);
  if (!verified) return;
  const state: Verdict = JSON.parse(verified);
  if (stored !== JSON.stringify(state.proof)) await save({ ...credential, proof: state.proof }, true);
  return state;
}
