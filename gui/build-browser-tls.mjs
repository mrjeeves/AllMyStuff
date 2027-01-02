// Keep the regular app WASM synchronous. Only the TLS instance for the
// connection requesting a signature suspends. No shared memory or workers.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function buildTls({root,cargo,target,bindgen,output}){
  const cwd=join(root,"crates","browser-tls");
  const dir=join(cwd,"target");
  execFileSync(cargo,["build","--release","--locked","--target",target,"--target-dir",dir],{cwd,stdio:"inherit"});
  // Run before bindgen introduces externref values. The Rust compiler only
  // passes integer pointers and lengths to the signing import.
  const wasm=join(dir,target,"release","browser_tls.wasm");
  const suspended=join(dir,"suspendable.wasm");
  const imports=WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(wasm)));
  const sign=imports.filter(i=>i.name.startsWith("__wbg_amsTlsSign_"));
  if(sign.length!==1)throw Error("Unexpected TLS signing import");
  const opt=fileURLToPath(new URL("./node_modules/binaryen/bin/wasm-opt",import.meta.url));
  execFileSync(process.execPath,[opt,wasm,"--all-features","--asyncify",
    "--pass-arg=asyncify-imports@"+sign[0].module+"."+sign[0].name,"-o",suspended],{stdio:"inherit"});
  execFileSync(bindgen,[suspended,"--target","no-modules",
    "--no-typescript","--out-dir",output,"--out-name","ams-tls"],{cwd,stdio:"inherit"});
  const js=join(output,"ams-tls.js");
  const glue=readFileSync(js,"utf8");
  if(!glue.includes("let wasm_bindgen ="))throw Error("Unexpected TLS binding");
  // A factory, not one global mutable signer. Reuse the compiled module,
  // never the session's binding, stack, memory, or private CryptoKey.
  writeFileSync(js,"export function makeBinding(amsTlsSign){\n"+glue+"\nreturn wasm_bindgen;\n}\n");
}
