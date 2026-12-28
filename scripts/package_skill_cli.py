"""Exercise the shipped recipes using the actual CLI, without a desktop or live fleet."""

import argparse
import hashlib
import json
from pathlib import Path
import shlex
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from package_skill import require


def check(cli, archive, work):
    def apps(*args):
        output = subprocess.check_output([cli, "apps", *args], cwd=work, timeout=30)
        response = json.loads(output)
        require(response["ok"], f"CLI rejected {args}")
        return response

    with ZipFile(archive) as package:
        base = "allmystuff/references/"
        creation = package.read(base + "creating-apps.md").decode()
        sharing = package.read(base + "sharing-and-maintaining-apps.md").decode()
        games = package.read(base + "multiplayer-and-game-storage.md").decode()
        browser = package.read(base + "browser-sessions.md").decode()
        services = package.read(base + "services-and-clients.md").decode()
        compute = package.read(base + "fleet-compute.md").decode()

    commands = apps("--help", "--json")["commands"]
    for verb in ("template", "pack"):
        require(commands[verb]["offline"], f"{verb} now requires a desktop")
    for verb, guide in (("make-mine", sharing), ("catalog", sharing), ("web", sharing),
                        ("browser", browser), ("resources", services), ("inspect", services),
                        ("launch", services), ("setup", services), ("list", compute)):
        require(not commands[verb]["offline"] and f"apps {verb}" in guide,
                f"Missing desktop app workflow for {verb}")
        focused = apps(verb, "--help", "--json")
        require(focused["commands"][verb] == commands[verb], f"Inconsistent help for {verb}")
    for action in ("tabs", "new", "resume", "desktop", "default", "bookmarks", "sync", "history", "downloads", "save", "stop"):
        require(action in commands["browser"]["usage"] and f"--action {action}" in browser,
                f"Missing browser workflow for {action}")
    require("apps web URL --mode online" in creation and "apps web URL --mode offline" in creation,
            "Missing online or offline installation guide")
    for action in ("check", "update", "network", "resume", "save-page", "open-page", "clear-page"):
        require(action in commands["web"]["usage"] and action in sharing, f"Missing browser workflow for {action}")
    for action in ("alerts", "read", "retry", "dismiss", "status", "updates", "approve", "install"):
        require(f"catalog --action {action}" in sharing and action in commands["catalog"]["usage"],
                f"Catalog workflow missing for {action}")

    # Read the example lines from the ZIP. Only allow the two local operations
    # and fixture paths, never arbitrary shell text or a command that sends a message.
    def example(verb):
        prefix = "allmystuff apps " + verb + " "
        line, = [line for line in creation.splitlines() if line.startswith(prefix)]
        args = shlex.split(line[len(prefix):])
        allowed = {"page", "--out", "game.json", "--dir", "./game", "game.amsapp", "--json"}
        require(set(args) <= allowed, f"Review the {verb} fixture for {line}")
        return [verb, *args]

    manifest = work / "game.json"
    apps(*example("template"))
    app = json.loads(manifest.read_bytes())
    app.update(id="studio.cards", name="Cards", version="1.0.0", visibility="private")
    manifest.write_text(json.dumps(app), encoding="utf-8")
    folder = work / "game"
    folder.mkdir()
    (folder / "index.html").write_bytes(b"<h1>Cards</h1>")
    (folder / "board.json").write_bytes(b"[]")
    output = work / "game.amsapp"
    pack = example("pack")
    preview = apps(*pack, "--dry-run")
    require(preview["dryRun"] and not output.exists(), "Preview wrote a package")
    packed = apps(*pack)
    magic, header, payload = output.read_bytes().split(b"\n", 2)
    require(magic == b"AMSAPP2" and json.loads(header) == packed["result"], "Bad package header")
    page = packed["result"]
    require(page == preview["result"] and page["id"] == app["id"], "Preview drift")
    bundle = page["page"]["bundle"]
    require(bundle["files"] == 2 and bundle["sha256"] == hashlib.sha256(payload).hexdigest(),
            "Missing or corrupted assets")

    # Repack a single page larger than the legacy inline limit as a new version.
    app["version"] = "1.1.0"
    manifest.write_text(json.dumps(app), encoding="utf-8")
    (work / "cards.html").write_bytes(b"<p>Cards</p>" * 100_000)
    update = apps("pack", "game.json", "--html", "cards.html", "--out", "next.amsapp", "--json")
    require(update["result"]["id"] == page["id"] and update["result"]["version"] == "1.1.0"
            and update["result"]["page"]["bundle"]["unpacked"] > 1024**2,
            "The single-page update lost identity, version or data")

    for name, guide in (("davinci-client", creation), ("davinci-server", creation),
                        ("high-tide", games), ("last-light", games)):
        template = apps("template", name, "--json")["result"]
        require(f"apps template {name}" in guide, f"Missing recipe for {name}")
        if name.startswith("davinci"):
            client = name == "davinci-client"
            require(template["id"] in guide and template["client"]["server"] is client,
                    f"Incorrect {name} recipe")
            if client:
                require(not template["setup"]["drives"][0]["optional"], "Media drive missing")
        else:
            require(template["page"]["multiplayer"] and template["page"]["html"],
                    f"Invalid game template {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cli", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as temp:
        check(args.cli.resolve(strict=True), args.archive, Path(temp))
    print("Packaged game, update and client/server recipes passed.")
