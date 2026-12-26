#!/usr/bin/env python3
"""Build the standalone skill and Claude and OpenAI plugin ZIPs. Python 3.11+."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import tomllib
from zipfile import ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
SKILL = "skills/allmystuff/SKILL.md"
GUIDES = Path(SKILL).parent / "references"
MARKETPLACE = "allmystuff-tools"
SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def guides(root, body):
    """Only ship local guides named by the entry point. Never archive a directory blindly."""
    folder = root / GUIDES
    require(folder.is_dir() and not folder.is_symlink(), "Missing or linked references folder")
    paths = set()
    for link in re.findall(r"\]\(([^)]+)\)", body):
        if link.startswith(("https://", "#")):
            continue
        require(re.fullmatch(r"references/[a-z0-9]+(?:-[a-z0-9]+)*\.md", link),
                f"Invalid local guide link: {link}")
        paths.add(link)
    require(paths, "No guides linked from SKILL.md")
    files = {}
    for link in sorted(paths):
        path = folder.parent / link
        require(path.is_file() and not path.is_symlink() and path.resolve().parent == folder.resolve(),
                f"Missing or linked guide: {link}")
        text = path.read_text(encoding="utf-8")
        require(text.strip(), f"Empty guide: {link}")
        files[link] = text.encode()
    for path in folder.glob("*.md"):
        require(f"references/{path.name}" in files, f"Unlinked guide: {path.name}")
    return files


def packages(root, tag=None):
    def read(path):
        # Normalize text checkouts on Windows. Only package named inputs.
        return (root / path).read_text(encoding="utf-8")

    version = tomllib.loads(read("Cargo.toml"))["workspace"]["package"]["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?", version), "Invalid AMS version")
    require(tag is None or tag == f"v{version}", f"Expected tag v{version}, got {tag}")

    skill = read(SKILL)
    # This skill uses just two plain, single-line YAML fields.
    header, sep, body = skill.partition("\n---\n")
    name, _, description = header.partition("\ndescription: ")
    require(name == "---\nname: allmystuff" and sep and body.strip(), f"Invalid {SKILL}")
    require(0 < len(description) <= 1024 and description[0].isalpha()
            and not any(s in description for s in ("\n", ": ", " #", "<", ">")),
            "Expected a plain one-line skill description")
    documents = {"SKILL.md": skill.encode(), **guides(root, body)}

    claude = json.loads(read("skills/.claude-plugin/plugin.json"))
    codex = json.loads(read("skills/.codex-plugin/plugin.json"))
    require(claude.pop("skills") == ["./allmystuff"], "Claude skill path changed")
    require(codex.pop("skills") == "./allmystuff", "Codex skill path changed")
    require(codex.pop("requires_local_executor") is True, "AMS needs local execution")
    ui = codex.pop("interface")
    require(ui["displayName"] == "AllMyStuff" and ui["defaultPrompt"], "Missing branding")
    require(claude == codex and claude["name"] == "allmystuff", "Plugin metadata differs")
    require(claude["version"] == version, "Run scripts/bump-version.sh to align plugin versions")
    require(claude["license"] == "MIT" and claude["description"].strip(), "Invalid metadata")

    for path, source in (
        (".claude-plugin/marketplace.json", "./skills"),
        (".agents/plugins/marketplace.json", {"source": "local", "path": "./skills"}),
    ):
        catalog = json.loads(read(path))
        entry, = catalog["plugins"]
        require(catalog["name"] == MARKETPLACE and entry["name"] == claude["name"]
                and entry["source"] == source, f"Invalid marketplace entry in {path}")

    # Release ZIPs use each host's default skills/ layout instead of the
    # marketplace's relative paths. No executables, hooks or app checkout.
    icon = (root / "gui/src-tauri/icons/icon.png").read_bytes()
    require(icon.startswith(b"\x89PNG\r\n\x1a\n"), "Invalid AMS icon")
    ui.update(logo="./assets/icon.png", composerIcon="./assets/icon.png")
    portable = {
        "$schema": SCHEMA,
        **codex,
        "extensions": {"com.openai": {"requires_local_executor": True, "interface": ui}},
    }

    def manifest(data):
        return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()

    license_text = read("LICENSE").encode()
    standalone = {f"allmystuff/{path}": data for path, data in documents.items()}
    shared = {f"skills/{path}": data for path, data in standalone.items()}
    return version, {
        "skill": {**standalone, "allmystuff/LICENSE": license_text},
        "claude": {**shared, "LICENSE": license_text, ".claude-plugin/plugin.json": manifest(claude)},
        "openai": {**shared, "LICENSE": license_text, "plugin.json": manifest(portable), "assets/icon.png": icon},
    }


def build(root, out, tag=None):
    version, bundles = packages(root, tag)
    out.mkdir(parents=True, exist_ok=True)
    for kind, files in bundles.items():
        path = out / f"allmystuff-{kind}-{version}.zip"
        with ZipFile(path, "w") as archive:
            for name, data in sorted(files.items()):
                entry = ZipInfo(name)  # Fixed timestamp and no platform-dependent compression.
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, data)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        path.with_suffix(".zip.sha256").write_text(
            f"{digest}  {path.name}\n", encoding="ascii", newline="\n"
        )
        print(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "target/agent-skill")
    parser.add_argument("--tag", help="Require a matching AMS release tag")
    args = parser.parse_args()
    build(ROOT, args.out, args.tag)
