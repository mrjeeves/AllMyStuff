// Each runner handles one job at a time. Move each target directory out of
// the checkout before the next git clean, without compressing or copying it.
// Keeping Cargo's normal output paths is important for Tauri's sidecars.
const fs = require('node:fs');
const path = require('node:path');
const { GITHUB_WORKSPACE: repo, GITHUB_JOB: job, GITHUB_ENV, GITHUB_STATE, STATE_save } = process.env;
const workspaces = {
  rust: ['.'],
  gui: [],
  'gui-mobile': ['gui/mobile'],
  node: ['node'],
  'node-intel': ['node'],
  'gui-backend': ['gui/src-tauri', 'gui/mobile'],
  bundles: ['.', 'node', 'gui/src-tauri'],
  check: ['.'],
};
if (!Object.hasOwn(workspaces, job)) throw new Error('Unknown cache job');
const base = path.resolve(repo, '..', '.ams-cache');
const scope = job === 'bundles' ? 'release' : 'ci';
const saving = STATE_save === 'true';

if (!saving) {
  fs.appendFileSync(GITHUB_STATE, 'save=true\n');
  fs.appendFileSync(GITHUB_ENV, 'npm_config_store_dir=' + path.join(base, 'pnpm') + '\n');
  fs.appendFileSync(GITHUB_ENV, 'npm_config_prefer_offline=true\n');
  const { bavail, bsize } = fs.statfsSync(repo);
  if (bavail * bsize < 20 * 1024 ** 3) {
    console.log('::warning::Less than 20 GiB free. Reclaiming local Cargo build caches.');
    for (const lane of ['ci', 'release']) {
      fs.rmSync(path.join(base, lane), { recursive: true, force: true });
    }
  }
}

for (const workspace of workspaces[job]) {
  const target = path.join(repo, workspace, 'target');
  const cached = path.join(base, scope, workspace, 'target');
  const [from, to] = saving ? [target, cached] : [cached, target];
  if (!fs.existsSync(from)) {
    if (!saving) console.log('Cold Cargo cache for ' + workspace);
    continue;
  }
  if (!fs.lstatSync(from).isDirectory() || fs.existsSync(to)) {
    throw new Error('Unexpected cache path for ' + workspace);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  console.log((saving ? 'Saved ' : 'Restored ') + scope + ' Cargo cache for ' + workspace);
  if (!saving && workspace === 'gui/src-tauri') {
    // The checkout cleared gui/src-tauri/binaries. Always rerun the build
    // script that stages the pinned mesh and the current node binary.
    const now = new Date();
    fs.utimesSync(path.join(repo, '.myownmesh-rev'), now, now);
  }
}
