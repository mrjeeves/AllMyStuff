"""Exercise real launchd and Tauri update handoffs on a disposable macOS runner."""

import filecmp
import fcntl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import threading
import time


GUI = "allmystuff-gui"
CLI = "allmystuff"
DOMAIN = f"gui/{os.getuid()}"
LOGIN = Path.home() / "Library/LaunchAgents/AllMyStuff.plist"
UPDATES = Path.home() / ".allmystuff/updates"
PENDING = UPDATES / "pending.json"
HELPER = "com.allmystuff.autostart-refresh-"

# Drive the same IPC as Settings. Neither checkout needs a change to the Rust
# host. A fresh webview issues one ready request per launch.
PAGE = b"""<!DOCTYPE html><script>
(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    if (!await invoke('autostart_get')) await invoke('autostart_set', {enabled:true});
    if (!await invoke('autostart_get')) throw Error('login startup disabled');
    if ((await (await fetch('/ready', {cache:'no-store'})).text()) === 'apply')
        await invoke('update_relaunch');
})().catch(e => fetch('/error', {method:'POST', body:String(e)}));
</script>"""


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/ready":
            self.server.ready.set()
            if not self.server.apply.wait(120):
                return
            self.server.apply.clear()
            body = b"apply"
        else:
            body = PAGE
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        print(self.rfile.read(int(self.headers["Content-Length"])), flush=True)
        self.send_response(204)
        self.end_headers()


def launchctl(*args, check=True):
    return subprocess.run(
        ["/bin/launchctl", *args], check=check, capture_output=True, text=True, timeout=15
    )


def jobs():
    return {row[2]: row[0] for line in launchctl("list").stdout.splitlines()
            if len(row := line.split()) == 3}


def assert_stable(pid):
    # A legacy KeepAlive helper is throttled to roughly ten seconds.
    for _ in range(13):
        time.sleep(1)
        current = jobs()
        assert current.get("AllMyStuff") == pid and pid.isdigit(), current.get("AllMyStuff")
        assert not any(label.startswith(HELPER) for label in current)
    assert LOGIN.is_file()
    print(f"Stable login GUI {pid}, no refresh jobs", flush=True)


def stage(version, binaries, *kinds):
    # Staging is local. Synthetic higher versions exercise the normal downgrade
    # guard even while the PR and release share a package version.
    files = {"cli": CLI, "gui": GUI}
    artifacts = [{"kind": kind, "path": str(binaries / files[kind])} for kind in kinds]
    PENDING.write_text(json.dumps({"version": version, "artifacts": artifacts}))


def test_upgrade(directory, previous, candidate, server):
    for name in (CLI, GUI):
        assert not filecmp.cmp(previous / name, candidate / name, shallow=False)
        shutil.copy2(previous / name, directory / name)
    gui, cli = directory / GUI, directory / CLI
    # The stock CLI can update itself. A stock GUI probing a stock CLI under
    # pending.lock would deadlock before any patched code gets to execute.
    UPDATES.mkdir(parents=True, exist_ok=True)
    stage("0.5.14", candidate, "cli")
    subprocess.run([cli, "update", "apply"], check=True, timeout=20)
    assert not PENDING.exists() and filecmp.cmp(cli, candidate / CLI, shallow=False)
    with (UPDATES / "pending.lock").open("r+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for verb in ["--version", "-V", "version"]:
            subprocess.run([cli, verb], check=True, timeout=5)

    # Start the genuine previous GUI through launchd with login enabled.
    LOGIN.parent.mkdir(parents=True, exist_ok=True)
    LOGIN.write_bytes(plistlib.dumps({
        "Label": "AllMyStuff", "ProgramArguments": [str(gui), "--minimized"],
        "RunAtLoad": True, "StandardErrorPath": str(directory / "gui.stderr"),
    }))
    launchctl("bootstrap", DOMAIN, LOGIN)
    assert server.ready.wait(35), jobs().get("AllMyStuff")
    for version, mode in [("0.5.14", "submit"), ("0.5.15", "bootstrap")]:
        pid = jobs()["AllMyStuff"]
        server.test_helpers.add(HELPER + pid)
        print(f"Applying from {pid} via {mode}", flush=True)
        if mode == "bootstrap":
            # Prove the new updater can handle the opposite installation order.
            shutil.copy2(previous / CLI, cli)
        stage(version, candidate, "gui", "cli")
        server.ready.clear()
        server.apply.set()
        if not server.ready.wait(40):
            print(f"Pending={PENDING.exists()}, active jobs={[(k,v) for k,v in jobs().items() if k == 'AllMyStuff' or k.startswith(HELPER)]}")
            print(LOGIN.read_text() if LOGIN.exists() else "Login plist missing")
            for label in ["AllMyStuff", HELPER + pid]:
                result = launchctl("print", DOMAIN + "/" + label, check=False)
                for line in result.stdout.splitlines():
                    if any(field in line for field in ("program =", "runs =", "state =", "exit", "reason", "pid =", "properties =")):
                        print(line)
            err = directory / "gui.stderr"
            if err.exists():
                print(err.read_text(errors="replace")[-2000:])
            raise AssertionError(f"Missing GUI after {mode}")
        assert not PENDING.exists()
        assert filecmp.cmp(gui, candidate / GUI, shallow=False)
        assert filecmp.cmp(cli, candidate / CLI, shallow=False)
        new_pid = jobs()["AllMyStuff"]
        assert new_pid != pid
        assert_stable(new_pid)

    # Force an error by naming a parent that stays alive past the timeout.
    label = HELPER + str(os.getpid())
    errors = directory / "helper.stderr"
    launchctl("submit", "-l", label, "-e", errors, "--", gui,
              "--macos-autostart-refresh", str(os.getpid()))
    assert label in jobs()
    # launchd may defer starting the job. Observe the actual run, including
    # the timeout path, and fail if a second process ever replaces it.
    deadline = time.monotonic() + 40
    seen = set()
    while label in (current := jobs()):
        assert current.get("AllMyStuff") == new_pid
        if current[label].isdigit() and current[label] not in seen:
            seen.add(current[label])
            print(f"Refresh helper started as {current[label]}", flush=True)
        if len(seen) > 1 or time.monotonic() >= deadline:
            if errors.exists():
                print(errors.read_text(errors="replace")[-1000:])
            raise AssertionError(launchctl("list", label, check=False).stdout)
        time.sleep(0.25)
    assert len(seen) == 1
    assert "did not exit within 10 seconds" in errors.read_text()
    print("Timed-out refresh retired itself after one run", flush=True)
    assert_stable(new_pid)


if __name__ == "__main__":
    if (sys.platform != "darwin" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or LOGIN.exists() or PENDING.exists() or os.environ.get("ALLMYSTUFF_HOME")
            or "AllMyStuff" in jobs() or any(k.startswith(HELPER) for k in jobs())):
        sys.exit("Requires a clean GitHub-hosted macOS runner")
    launchctl("print", DOMAIN)
    # Avoid /var/folders (a symlink on macOS). Tauri refuses to relaunch
    # from a symlinked path. Use the same home volume as a portable install.
    with (tempfile.TemporaryDirectory(dir=Path.home().resolve()) as tmp,
          ThreadingHTTPServer(("127.0.0.1", 1430), Page) as server):
        server.test_helpers = {HELPER + str(os.getpid())}
        server.ready = threading.Event()
        server.apply = threading.Event()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            test_upgrade(Path(tmp), Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), server)
        finally:
            for name in jobs():
                if name == "AllMyStuff" or name in server.test_helpers:
                    launchctl("bootout", DOMAIN + "/" + name, check=False)
            LOGIN.unlink(missing_ok=True)
            server.shutdown()
