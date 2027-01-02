// Rust constructs and verifies both domain-separated challenges. Never hand
// the browser's Ed25519 seed to JS protocol code, a worker or a WASM instance.
export async function signChallenge(exchange, key, hello, fingerprint) {
  const payload = exchange.challenge(hello, fingerprint);
  const hybrid = exchange.hybrid_challenge();
  return Promise.all([payload, hybrid].map(async bytes =>
    new Uint8Array(await crypto.subtle.sign("Ed25519", key, bytes))));
}

export async function protectIdentity(previous, transaction, id) {
  if (!previous.privateKey || !previous.publicKey) throw Error("Incomplete browser device identity.");
  if (!previous.privateKey.extractable) return previous;

  // IndexedDB can auto-commit while WebCrypto is pending. Mark the record
  // first, then compare inside a new transaction. Concurrent tabs share the
  // same marker and preserve renames. Never resurrect a forgotten device.
  const change = async mutate => {
    let result;
    await transaction("readwrite", store => {
      const request = store.get(id);
      request.onsuccess = () => {
        const current = request.result;
        if (!current) return;
        result = mutate(current);
        if (result && result !== current) store.put(result, id);
      };
      return request;
    });
    if (!result) throw Error("Device identity changed. Reload this tab.");
    return result;
  };
  const record = await change(current => current.migration || !current.privateKey.extractable
    ? current : { ...current, migration:crypto.randomUUID() });
  if (!record.privateKey.extractable) return record;

  // Only the one-time conversion of a legacy key needs PKCS#8.
  const legacy = new Uint8Array(await crypto.subtle.exportKey("pkcs8", record.privateKey));
  try {
    const privateKey = await crypto.subtle.importKey("pkcs8", legacy, "Ed25519", false, ["sign"]);
    const probe = crypto.getRandomValues(new Uint8Array(32));
    const proof = await crypto.subtle.sign("Ed25519", privateKey, probe);
    if (!await crypto.subtle.verify("Ed25519", record.publicKey, proof, probe)) {
      throw Error("Browser identity verification failed. The original key was preserved.");
    }
    return await change(current => {
      if (!current.privateKey.extractable) return current;
      if (current.migration !== record.migration) return undefined;
      const next = { ...current, privateKey };
      delete next.migration;
      return next;
    });
  } finally { legacy.fill(0); }
}
