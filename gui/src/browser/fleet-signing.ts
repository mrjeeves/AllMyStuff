// The WASM change retains the verified history until commit consumes it.
// The device's signing key always stays in Web Crypto.
export interface PreparedFleetChange {
  approval_request?(): string | undefined;
  attach_approval?(proof:string): boolean;
  payload(): Uint8Array<ArrayBuffer>;
  witness_payload(): Uint8Array<ArrayBuffer> | undefined;
  commit(signature: Uint8Array, witness: Uint8Array): string | undefined;
  free(): void;
}

export async function signFleetChange(key: CryptoKey, change?: PreparedFleetChange) {
  if (!change) return undefined;
  const sign = async (payload: Uint8Array<ArrayBuffer>) =>
    new Uint8Array(await crypto.subtle.sign("Ed25519", key, payload));
  let signatures;
  try {
    const witness = change.witness_payload();
    signatures = await Promise.all([sign(change.payload()), witness ? sign(witness) : new Uint8Array()]);
  } catch (error) {
    change.free();
    throw error;
  }
  return change.commit(...signatures);
}
