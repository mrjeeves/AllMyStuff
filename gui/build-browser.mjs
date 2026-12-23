// Produce a self-contained set of website assets. Keep the generated JS
// glue and WASM binary from the same invocation and use Cargo's target dir.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { build } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const gui = dirname(fileURLToPath(import.meta.url));
const root = dirname(gui);
const target = "wasm32-unknown-unknown";
const dist = join(gui, "dist-browser");
const output = join(dist, "app", "runtime");
const bindgen = process.env.WASM_BINDGEN || "wasm-bindgen";
const cargo = process.env.CARGO || "cargo";
const metadata = JSON.parse(execFileSync(cargo,
  ["metadata", "--locked", "--no-deps", "--format-version", "1"],
  { cwd: root, encoding: "utf8" }));
const crate = metadata.packages.find(p => p.name === "allmystuff-browser-core");
const expected = crate.dependencies.find(d => d.name === "wasm-bindgen").req.replace(/^=/, "");
const installed = execFileSync(bindgen, ["--version"], { encoding: "utf8" }).trim();
if (installed !== "wasm-bindgen " + expected) {
  throw new Error("Browser WASM requires wasm-bindgen-cli " + expected + ". Found " + installed);
}
execFileSync(cargo, ["build", "--locked", "--release", "-p", crate.name, "--target", target],
  { cwd: root, stdio: "inherit" });
rmSync(dist, { recursive: true, force: true });
cpSync(join(gui, "browser"), dist, { recursive: true });
// The public changelog travels with the matching app. Do not publish pending PR notes.
const readChanges = name => JSON.parse(readFileSync(join(gui, "changes", name), "utf8"));
writeFileSync(join(dist, "assets/releases.json"),
  JSON.stringify([readChanges("current.json"), ...readChanges("history.json")]) + "\n");
await build({ root: gui, configFile: join(gui, "vite.browser.config.ts") });
const wasm = join(metadata.target_directory, target, "release", "allmystuff_browser_core.wasm");
execFileSync(bindgen, [wasm, "--target", "web", "--no-typescript", "--out-dir", output, "--out-name", "ams-browser-core"],
  { cwd: gui, stdio: "inherit" });

// Separate Cargo resolution. The TLS adapter and Chat currently need
// incompatible kem versions. Both outputs use the same bindgen ABI.
const chat = join(root, "crates", "browser-chat-v2");
execFileSync(cargo, ["build", "--locked", "--release", "--target", target, "--target-dir", join(chat, "target")],
  { cwd: chat, stdio: "inherit" });
execFileSync(bindgen, [join(chat, "target", target, "release", "browser_chat_v2.wasm"),
  "--target", "web", "--no-typescript", "--out-dir", output, "--out-name", "ams-chat-v2"],
  { cwd: gui, stdio: "inherit" });

// The phone player is an independent build with no AMS startup, device
// enrollment, profile, fleet, Chat or mounted service. It uses the same
// sandbox and anonymous venue protocol as the desktop page view.
const phone = join(dist, "play", "high-tide");
const runtime = join(phone, "runtime");
await build({
  root: gui, configFile: false, publicDir: false,
  plugins: [svelte({ compilerOptions: { css: "injected" } })],
  resolve: { conditions: ["browser", "module", "import", "default"] },
  build: {
    target: "es2022", outDir: runtime,
    lib: { entry: "src/phone-player.ts", formats: ["es"], fileName: () => "player.js" },
    rollupOptions: {output: {inlineDynamicImports: true}},
  },
});
for (const name of ["ams-browser-core.js","ams-browser-core_bg.wasm"])
  cpSync(join(output,name),join(runtime,name));
const example = join(gui, "examples", "ecosystem");
const page = JSON.parse(readFileSync(join(example,"high-tide.json"),"utf8"));
page.page.html = readFileSync(join(example,"high-tide.html"),"utf8").trim();
const template = name => readFileSync(join(gui,"phone",name),"utf8");
writeFileSync(join(phone,"app.amsapp"), JSON.stringify(page));
cpSync(join(example,"high-tide-icon.png"),join(phone,"icon.png"));
cpSync(join(example,"high-tide-icon-192.png"),join(phone,"icon-192.png"));
writeFileSync(join(phone,"index.html"), template("index.html")
  .replaceAll("__PAGE_ID__",page.id).replaceAll("__PAGE_TITLE__",page.name));
writeFileSync(join(phone,"manifest.webmanifest"), JSON.stringify({
  name:page.name,short_name:page.name,id:"./",start_url:"./",scope:"./",
  display:"standalone",theme_color:"#092533",background_color:"#092533",
  icons:[{src:"./icon.png",type:"image/png",sizes:"512x512"},
    {src:"./icon-192.png",type:"image/png",sizes:"192x192"}],
}));
const revision = createHash("sha256");
for (const path of readdirSync(phone,{recursive:true}).sort())
  if (path !== "runtime") revision.update(readFileSync(join(phone,path)));
writeFileSync(join(phone,"worker.js"),template("worker.js").replace("__BUILD__",revision.digest("hex")));

// A web-only fix can ship under the same desktop version. Stamp the small
// launch page itself so the updater checks the build that will actually load.
const digest = createHash("sha256");
for (const file of readdirSync(dist, { recursive: true }).sort()) {
  if (!/\.(html|js|css|wasm|webmanifest)$/.test(file)) continue;
  digest.update(file.replaceAll("\\", "/")).update("\0").update(readFileSync(join(dist, file)));
}
const { version } = JSON.parse(readFileSync(join(gui, "package.json"), "utf8"));
const id = version + "+" + digest.digest("hex").slice(0, 16);
for (const path of ["app/index.html", "assets/browser-app.js"]) {
  const file = join(dist, path);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("__AMS_BUILD__", id));
}
