// The wire transcript, pinned public keys and record processing stay in MoM.
// Only CertificateVerify pauses for the browser's non-exportable key.
let compiled;
async function load() {
  const url = new URL(/* @vite-ignore */ "./ams-tls.js", import.meta.url);
  const binary = new URL("./ams-tls_bg.wasm", url);
  const build = document.documentElement.dataset.amsBuild;
  if (build) url.search = binary.search = "?build=" + build;
  const [glue, response] = await Promise.all([import(/* @vite-ignore */ url.href), fetch(binary)]);
  if (!response.ok) throw Error("Could not load the TLS module.");
  return { makeBinding:glue.makeBinding, module:await WebAssembly.compile(await response.arrayBuffer()) };
}

export async function createBrowserTls(identity, peer, client, runtime) {
  const {makeBinding,module} = runtime ?? await (compiled ??= load().catch(e=>{compiled=undefined;throw e;}));
  let stack, request, signature, busy=false, closed=false;
  let key=identity.privateKey;
  const binding=makeBinding((input,length,out)=>{
    if (wasm.asyncify_get_state()===2) {
      wasm.asyncify_stop_rewind();
      if (!signature || signature.length!==64 || closed) return false;
      new Uint8Array(wasm.memory.buffer,out,64).set(signature);
      return true;
    }
    if (!busy || closed || !key || length>1024 || request) return false;
    request=crypto.subtle.sign("Ed25519",key,new Uint8Array(wasm.memory.buffer,input,length).slice());
    wasm.asyncify_start_unwind(stack);
    return false;
  });
  const wasm=binding.initSync({module});
  const channel=new binding.BrowserTls(identity.id,peer,client);
  return {
    ready:()=>channel.ready(),
    flight:()=>channel.flight(),
    seal:frame=>channel.seal(frame),
    free(){
      if (closed) return;
      closed=true;
      key=undefined;
      if(!busy) channel.free();
    },
    async open(packet){
      if (busy || closed) throw Error("Unavailable TLS channel");
      if(channel.ready())return channel.open(packet);
      busy=true;
      try{
        stack=channel.begin(packet);
        channel.advance();
        if (wasm.asyncify_get_state()===1) {
          wasm.asyncify_stop_unwind();
          try { signature=new Uint8Array(await request); }
          catch { signature=undefined; } // rewind to release Rust borrows, then fail closed
          wasm.asyncify_start_rewind(stack);
          channel.advance();
          if(wasm.asyncify_get_state()!==0)throw Error("Unexpected TLS signing state");
        }
        const data=channel.finish();
        if(channel.ready())key=undefined;
        return data;
      } finally {
        busy=false;
        request=signature=undefined;
        if(closed)channel.free();
      }
    }
  };
}
