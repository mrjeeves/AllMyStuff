// Produce a self-contained set of website assets. Keep the generated JS
// glue and WASM binary from the same invocation and use Cargo's target dir.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { build } from "vite";
import { buildTls } from "./build-browser-tls.mjs";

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
buildTls({root,cargo,target,bindgen,output});
execFileSync(bindgen, [wasm, "--target", "web", "--no-typescript", "--out-dir", output, "--out-name", "ams-browser-core"],
  { cwd: gui, stdio: "inherit" });

// A shared Cargo target can contain another checkout's cdylib. Fail
// before publishing a JS/WASM pair with different fleet or recovery interfaces.
const bindings = readFileSync(join(output, "ams-browser-core.js"), "utf8");
for (const symbol of ["browser_fleet_prepare","BrowserVenueRecovery","mesh_same_offer_generation","mesh_handshake_timeout_ms", "mesh_wake_gap"]) {
  if (!bindings.includes("export class " + symbol + " ") && !bindings.includes("export function " + symbol + "(")) {
    throw new Error("The built browser runtime is missing " + symbol + ". Rebuild with an isolated Cargo target.");
  }
}

// Separate Cargo resolution. The TLS adapter and Chat currently need
// incompatible kem versions. Both outputs use the same bindgen ABI.
const chat = join(root, "crates", "browser-chat-v2");
execFileSync(cargo, ["build", "--locked", "--release", "--target", target, "--target-dir", join(chat, "target")],
  { cwd: chat, stdio: "inherit" });
execFileSync(bindgen, [join(chat, "target", target, "release", "browser_chat_v2.wasm"),
  "--target", "web", "--no-typescript", "--out-dir", output, "--out-name", "ams-chat-v2"],
  { cwd: gui, stdio: "inherit" });

// A web-only fix can ship under the same desktop version. Stamp the small
// launch page itself so the updater checks the build that will actually load.
const digest = createHash("sha256");
// Only files shipped with this build are eligible for offline use. Include
// icons, illustrations, release data, lazy imports and all WASM modules.
const shipped = readdirSync(dist, { recursive: true }).sort().filter(file =>
  /\.(html|js|css|wasm|webmanifest|png|svg|webp|mp4|json|woff2?|txt)$/.test(file));
for (const file of shipped) {
  digest.update(file.replaceAll("\\", "/")).update("\0").update(readFileSync(join(dist, file)));
}
const { version } = JSON.parse(readFileSync(join(gui, "package.json"), "utf8"));
const id = version + "+" + digest.digest("hex").slice(0, 16);
const shell = ["/app/", ...shipped.map(file => "/" + file.replaceAll("\\", "/"))
  .filter(file => file !== "/app/notifications-sw.js" && file !== "/app/index.html")];
const worker = join(dist, "app", "notifications-sw.js");
writeFileSync(worker, readFileSync(worker, "utf8").replace("/*__AMS_SHELL__*/[]", JSON.stringify(shell)));
for (const path of ["app/index.html", "assets/browser-app.js", "app/notifications-sw.js"]) {
  const file = join(dist, path);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("__AMS_BUILD__", id));
}
