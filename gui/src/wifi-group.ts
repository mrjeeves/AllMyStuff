// Explicit opt-in only. This is a coarse rendezvous hint. A shared NAT
// doesn't prove proximity and never admits a peer. Keep the observed address
// out of storage, UI, and public signaling. Only host ICE goes into the game.
export async function wifiGroup(): Promise<string> {
  const pc = new RTCPeerConnection({iceServers:[{urls:"stun:stun.cloudflare.com:3478"}]});
  try {
    pc.createDataChannel("address");
    const result = new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error("Address unavailable")), 7000);
      pc.onicecandidate = ({candidate}) => {
        if (!candidate || candidate.type !== "srflx" || !candidate.address) return;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate.address)) return;
        clearTimeout(timeout);
        resolve(candidate.address);
      };
    });
    await Promise.all([result,pc.createOffer().then(offer=>pc.setLocalDescription(offer))]);
    return (await result) + "|" + Math.floor(Date.now()/3600000);
  } finally { pc.close(); }
}
