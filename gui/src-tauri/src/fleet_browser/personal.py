"""One temporary Chrome desktop. Run only in the dedicated AMS guest."""
import base64
import json
import math
import os
import secrets
import select
import signal
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

WIDTH, HEIGHT = 1280, 720
KEYS = {
    "Enter": "Return", "Backspace": "BackSpace", "Tab": "Tab",
    "Delete": "Delete", "Escape": "Escape", "ArrowLeft": "Left",
    "ArrowRight": "Right", "ArrowUp": "Up", "ArrowDown": "Down",
    "Home": "Home", "End": "End", "PageUp": "Prior", "PageDown": "Next",
    "reload": "F5", "newTab": "ctrl+t", "address": "ctrl+l",
    "back": "alt+Left", "forward": "alt+Right",
}


def event_args(event):
    """Translate only the viewer's known actions. Never run a shell."""
    if not isinstance(event, dict):
        return []
    kind = event.get("kind")
    if kind == "key" and isinstance(event.get("key"), str):
        key = KEYS.get(event["key"])
        return ["key", key] if key else []
    if kind == "text":
        value = event.get("text")
        if isinstance(value, str) and 0 < len(value) <= 1024 and value.isprintable():
            # Never expose keystrokes in process arguments.
            return ["type", "--delay", "1", "--file", "-"]
        return []
    x, y = event.get("x"), event.get("y")
    if not all(type(n) in (int, float) and 0 <= n <= 1 for n in (x, y)):
        return []
    args = ["mousemove", str(round(x * (WIDTH - 1))), str(round(y * (HEIGHT - 1)))]
    if kind == "move":
        return args
    if kind in ("down", "up", "click"):
        return args + [{"down": "mousedown", "up": "mouseup", "click": "click"}[kind], "1"]
    if kind == "wheel":
        delta = event.get("delta")
        if type(delta) in (float, int) and -10000 <= delta <= 10000 and delta:
            return args + ["click", "--repeat", str(min(6, math.ceil(abs(delta) / 100))),
                           "--delay", "10", "5" if delta > 0 else "4"]
    return []


def spawn(*args, output=sp.DEVNULL):
    return sp.Popen(args, stdin=sp.DEVNULL, stdout=output, stderr=sp.DEVNULL,
                    start_new_session=True)


def stop(process):
    if process is None:
        return
    if process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=1)
        except sp.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        except ProcessLookupError:
            pass
    if process.stdout:
        process.stdout.close()


def start_capture():
    # H.264 constrained baseline + AAC, fragmented for MSE on desktop and iOS.
    # The only PulseAudio source is the monitor of our own null output.
    return spawn(
        "ffmpeg", "-nostdin", "-loglevel", "error",
        "-thread_queue_size", "8", "-f", "x11grab", "-video_size", f"{WIDTH}x{HEIGHT}",
        "-framerate", "20", "-i", os.environ["DISPLAY"],
        "-thread_queue_size", "32", "-f", "pulse", "-fragment_size", "3840",
        "-i", "ams.monitor", "-c:v", "libx264", "-threads", "3", "-preset", "ultrafast",
        "-tune", "zerolatency", "-pix_fmt", "yuv420p", "-profile:v", "baseline",
        "-level:v", "3.1", "-g", "20", "-crf", "23", "-maxrate", "2500k",
        "-bufsize", "700k", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "112k",
        "-f", "mp4", "-movflags", "empty_moov+default_base_moof+frag_keyframe",
        "-frag_duration", "125000", "-flush_packets", "1", "pipe:1", output=sp.PIPE)


def display(root, services):
    # No inherited WSLg, Windows, Wayland, D-Bus or system sound connections.
    home = Path(root)
    os.environ.clear()
    os.environ.update(HOME=root, PATH="/usr/local/bin:/usr/bin:/bin", USER="amsbrowser",
                      LANG="C.UTF-8", DISPLAY=":78", XAUTHORITY=str(home / ".Xauthority"),
                      XDG_RUNTIME_DIR=root, PULSE_SERVER="unix:" + root + "/pulse.sock",
                      PULSE_SINK="ams", PULSE_SOURCE="ams.monitor")
    os.chdir(root)
    bus = "unix:path=" + root + "/session-bus"
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = bus
    services.append(spawn("dbus-daemon", "--session", "--nofork", "--address=" + bus))
    sp.run(["xauth", "add", ":78", ".", secrets.token_hex(16)], check=True, stderr=sp.DEVNULL)
    services.append(spawn("Xvfb", ":78", "-screen", "0", f"{WIDTH}x{HEIGHT}x24",
                          "-auth", os.environ["XAUTHORITY"], "-nolisten", "tcp", "-noreset"))
    services.append(spawn("pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1",
                          "--load=module-native-protocol-unix socket=" + root + "/pulse.sock",
                          "--load=module-null-sink sink_name=ams rate=48000 channels=2"))
    for _ in range(100):
        if (home / "pulse.sock").exists() and not sp.call(
                ["xdotool", "getdisplaygeometry"], stdout=sp.DEVNULL, stderr=sp.DEVNULL):
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("No virtual desktop")
    # No keyboard shortcuts, root menu or application launcher from a full desktop.
    (home / "wm.xml").write_text('<openbox_config xmlns="http://openbox.org/3.4/rc">'
        '<desktops><number>1</number></desktops><keyboard/><mouse/></openbox_config>')
    services.append(spawn("openbox", "--config-file", str(home / "wm.xml")))
    services.append(spawn("/usr/bin/google-chrome-stable", "--no-first-run",
                          "--no-default-browser-check", "--user-data-dir=" + root + "/chrome",
                          "--disable-background-mode", "--start-maximized", "chrome://newtab/"))


def serve(services):
    capture = None
    last_read = 0
    try:
        while all(p.poll() is None for p in services):
            if capture and time.monotonic() - last_read > 12:
                stop(capture)
                capture = None
            if not select.select([sys.stdin], [], [], 0.4)[0]:
                continue
            line = sys.stdin.buffer.readline(20000)
            if not line:
                return
            req = json.loads(line)
            op = req["op"]
            reply = {"ok": True}
            if op == "shutdown":
                return
            if op in ("open", "leave"):
                stop(capture)
                capture = None
                sp.run(["xdotool", "mouseup", "1"], stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=2)
                if op == "open":
                    capture = start_capture()
                    last_read = time.monotonic()
            elif not capture or capture.poll() is not None:
                # A suspended phone may poll again after capture went idle.
                # End its stream without destroying the signed-in desktop.
                reply["detached"] = True
            elif op == "read":
                last_read = time.monotonic()
                # Bound latency and memory. Keep the stream ordered across pipe reads.
                data = bytearray()
                while len(data) < 180000 and select.select([capture.stdout], [], [], .008 if data else .11)[0]:
                    part = os.read(capture.stdout.fileno(), 32768)
                    if not part:
                        break
                    data += part
                reply["data"] = base64.b64encode(data).decode("ascii")
            elif op == "input":
                args = event_args(req["event"])
                if args:
                    data = req["event"]["text"].encode() if args[0] == "type" else b""
                    sp.run(["xdotool", *args], input=data, stdout=sp.DEVNULL,
                           stderr=sp.DEVNULL, timeout=5)
            print(json.dumps(reply, separators=(",", ":")), flush=True)
    finally:
        stop(capture)


def run():
    if (os.getuid() == 0 or not Path("/etc/ams-browser-v1").is_file()
            or Path("/mnt/c/Windows").exists()):
        raise RuntimeError("Requires the dedicated AMS browser guest")
    def terminate(*_):
        raise SystemExit(0)
    signal.signal(signal.SIGHUP, terminate)
    signal.signal(signal.SIGTERM, terminate)
    os.umask(0o077)
    # Place the profile, downloads and display sockets on tmpfs.
    if not os.path.ismount("/dev/shm"):
        raise RuntimeError("No temporary profile storage")
    with tempfile.TemporaryDirectory(prefix="ams-", dir="/dev/shm") as root:
        processes = []
        try:
            display(root, processes)
            serve(processes)
        finally:
            for proc in reversed(processes):
                stop(proc)
            os.chdir("/")


if __name__ == "__main__":
    run()
