// Run from an AMS checkout with the matching browser WASM already built.
import { spawn, execFileSync } from "node:child_process";
import { readFile, cp } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const target = resolve(root, "../../../target");
export const outDir = join(target, "qr-demo");

export async function prepare() {
  execFileSync("cargo", ["build", "--locked", "--manifest-path", join(root,"Cargo.toml"),
    "--target-dir", join(target, "qr-lab")], {stdio:"inherit", windowsHide:true});
  // Swap only the signaling venue and ICE settings for this build. The same
  // fleet controller, camera, peer protocol and WASM run in the normal PWA.
  const bundle = await build({
    configFile: false, root, base: "./", logLevel: "warn",
    plugins: [{
      name: "one-qr-only", enforce:"pre",
      resolveId(id, importer) {
        if (id === "./browser-venue.mjs" && importer?.endsWith("/browser-mesh.mjs"))
          return join(root,"transport.mjs").replaceAll("\\","/");
        if (id === "./index.mjs" && importer?.endsWith("/browser-fleet.ts"))
          return join(root,"mesh.mjs").replaceAll("\\","/");
      }
    }],
    build: {target:"es2022", outDir, emptyOutDir:false,
      rollupOptions:{output:{inlineDynamicImports:true,entryFileNames:"main.js", chunkFileNames:"[name].js", assetFileNames:"[name][extname]"}}}
  });
  const modules = bundle.output.flatMap(file=>Object.keys(file.modules ?? {}));
  if (modules.some(path=>path.endsWith("/browser-venue.mjs")) ||
      !modules.some(path=>path.endsWith("/one-qr/mesh.mjs")))
    throw Error("This lab must use local signaling only.");
  for (const file of ["ams-browser-core.js","ams-browser-core_bg.wasm"])
    await cp(resolve(root, "../../dist-browser/app/runtime", file), join(outDir,file));
}

const types = {js:"text/javascript", html:"text/html", css:"text/css", wasm:"application/wasm"};
export async function serve(ip = "127.0.0.1", phoneOrigin) {
  if (phoneOrigin && (new URL(phoneOrigin).origin !== phoneOrigin || !phoneOrigin.startsWith("https://")))
    throw Error("Provide the exact HTTPS origin hosting the phone lab.");
  if (ip !== "127.0.0.1" && !phoneOrigin) throw Error("The phone needs an HTTPS origin on a LAN.");
  let host;
  const server = createServer(async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Frame-Options","SAMEORIGIN");
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("X-Content-Type-Options","nosniff");
    const reject = () => res.writeHead(403).end();
    if (req.headers.host !== new URL(origin).host) return reject();
    const path = new URL(req.url,origin).pathname;
    if (req.method === "POST" && path === "/invite" && req.headers.origin === origin
        && req.headers["x-ams-lab"] === "1") {
      if (host && host.exitCode === null) return res.writeHead(409).end();
      const child = host = spawn(join(target,"qr-lab/debug/ams-qr-lab" + (process.platform==="win32"?".exe":"")),
        [ip, origin, phoneOrigin || origin], {stdio:["ignore","pipe","inherit"],windowsHide:true});
      let info = "";
      child.stdout.setEncoding("utf8").on("data", text => {
        info += text;
        if (!res.writableEnded && info.includes("\n")) {
          res.writeHead(200, {"Content-Type":"application/json"}).end(info.trim());
          info = "";
        }
      });
      const failed = () => { if (!res.writableEnded) res.writeHead(500).end(); };
      child.once("error", failed);
      child.once("exit", failed);
      return;
    }
    const name = path === "/" ? "index.html" : path.slice(1);
    const type = types[name.split(".").at(-1)];
    if (req.method !== "GET" || !type || !/^[\w.-]+$/.test(name)) return reject();
    try {
      const file = await readFile(join(name==="preview.html" ? root : outDir,name));
      res.writeHead(200,{"Content-Type":type}).end(file);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((done, fail) => server.once("error",fail).listen(0,"127.0.0.1",done));
  const origin = "http://127.0.0.1:"+server.address().port;
  return {
    origin, get host(){return host;},
    close() { if (host?.exitCode === null) host.kill(); server.close(); server.closeAllConnections(); }
  };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await prepare();
  const lab = await serve(...process.argv.slice(2));
  if (!process.argv[2]) console.log("Side by side",lab.origin + "/preview.html");
  console.log("Open the desktop at", lab.origin + "/?desktop");
  console.log("Use a separate phone profile at", process.argv[3] || lab.origin);
  process.once("SIGINT", () => lab.close());
  if (process.env.AMS_LAB_TEMPORARY) setTimeout(()=>lab.close(),60*60*1000).unref();
}
