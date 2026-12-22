#!/usr/bin/env python3
"""Exercise the real release bump with four tiny, offline Cargo workspaces."""

from datetime import date
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import github_release_notes
import release_notes


BUMP_SCRIPT = Path(__file__).with_name("bump-version.sh")
BASH = os.environ.get("BASH", "bash")
JSON_MANIFESTS = (
    "gui/package.json",
    "gui/mobile/package.json",
    "gui/mobile/tauri.conf.json",
    "skills/.claude-plugin/plugin.json",
    "skills/.codex-plugin/plugin.json",
)
MANIFESTS = (
    "Cargo.toml",
    "node/Cargo.toml",
    "gui/src-tauri/Cargo.toml",
    "gui/mobile/Cargo.toml",
)


class ReleaseBumpTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="allmystuff-version-bump-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.write("scripts/bump-version.sh", BUMP_SCRIPT.read_text(encoding="utf-8"))
        self.write("scripts/release_notes.py", BUMP_SCRIPT.with_name("release_notes.py").read_text(encoding="utf-8"))
        self.write("gui/changes/current.json", '{"version":"0.2.123","date":"2026-01-01","items":[]}\n')
        self.write("gui/changes/history.json", '[]\n')
        self.write(
            "Cargo.toml",
            '[workspace]\nmembers = ["crates/graph"]\n'
            'exclude = ["node", "gui/src-tauri", "gui/mobile", "pixels"]\n'
            '[workspace.package]\nversion = "0.2.123"\n'
            '[workspace.dependencies]\n'
            'allmystuff-graph = { path = "crates/graph", version = "0.2.123" }\n',
        )
        self.write(
            "crates/graph/Cargo.toml",
            '[package]\nname = "allmystuff-graph"\nversion.workspace = true\n'
            'edition = "2021"\n',
        )
        self.write("crates/graph/src/lib.rs", "")
        self.write(
            "pixels/Cargo.toml",
            '[workspace]\n[package]\nname = "allmystuff-pixels"\n'
            'version = "0.1.0"\nedition = "2021"\n',
        )
        self.write("pixels/src/lib.rs", "")
        for directory, name, graph_path, node_path, pixels_path in (
            ("node", "node", "../crates/graph", None, "../pixels"),
            ("gui/src-tauri", "gui", "../../crates/graph", "../../node", None),
            ("gui/mobile", "mobile", "../../crates/graph", "../../node", None),
        ):
            manifest = (
                f'[workspace]\n[package]\nname = "allmystuff-{name}"\n'
                'version = "0.2.123"\nedition = "2021"\n[dependencies]\n'
                f'allmystuff-graph = {{ path = "{graph_path}" }}\n'
            )
            if node_path:
                manifest += f'allmystuff-node = {{ path = "{node_path}" }}\n'
            if pixels_path:
                manifest += f'allmystuff-pixels = {{ path = "{pixels_path}" }}\n'
            self.write(f"{directory}/Cargo.toml", manifest)
            self.write(f"{directory}/src/lib.rs", "")
        for relative in JSON_MANIFESTS:
            self.write(relative, '{"version": "0.2.123"}\n')
        for manifest in MANIFESTS:
            self.cargo("generate-lockfile", "--offline", "--manifest-path", manifest)

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def cargo(self, *args):
        result = subprocess.run(
            ["cargo", *args], cwd=self.root, capture_output=True, text=True
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result

    def bump(self, version):
        return subprocess.run(
            [BASH, "scripts/bump-version.sh", version],
            cwd=self.root, capture_output=True, text=True,
        )

    def test_bump_keeps_all_four_workspaces_locked(self):
        for version in ("0.2.124", "0.3.0-rc.1"):
            result = self.bump(version)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            for manifest in MANIFESTS:
                metadata = json.loads(self.cargo(
                    "metadata", "--locked", "--offline", "--format-version", "1",
                    "--manifest-path", manifest,
                ).stdout)
                packages = {package["name"]: package["version"] for package in metadata["packages"]}
                self.assertEqual(packages["allmystuff-graph"], version)
                if manifest != "Cargo.toml":
                    self.assertEqual(packages["allmystuff-node"], version)
                    self.assertEqual(packages["allmystuff-pixels"], "0.1.0")
                for name in ("allmystuff-gui", "allmystuff-mobile"):
                    if name in packages:
                        self.assertEqual(packages[name], version)
            for relative in JSON_MANIFESTS:
                self.assertEqual(json.loads((self.root / relative).read_text())["version"], version)

    def test_repo_release_notes(self):
        release_notes.pending()
        path = release_notes.CHANGES / "current.json"
        release = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(release["version"], json.loads((path.parents[1] / "package.json").read_text(encoding="utf-8"))["version"])
        history = path.with_name("history.json")
        entries = [release, *json.loads(history.read_text(encoding="utf-8"))]
        versions = [entry["version"] for entry in entries]
        self.assertEqual(len(versions), len(set(versions)))
        self.assertEqual("0.1.0", versions[-1])
        dates = [date.fromisoformat(entry["date"]) for entry in entries]
        self.assertEqual(dates, sorted(dates, reverse=True))
        for entry in entries:
            if "milestone" in entry:
                self.assertIsInstance(entry["milestone"], bool)
            for note in entry["items"]:
                # Backfilled summaries predate the per-PR icons.
                if entry is not release:
                    note = {"icon": "apps", **note}
                release_notes.validate(note, entry["version"])

    def test_github_notes_follow_the_tag_and_include_every_platform(self):
        release = {"version": "0.6.5", "items": [
            {"icon": "home", "title": "Home", "detail": "Find apps faster."},
            {"icon": "shield", "title": "Lock", "detail": "Close the last tab.", "platform": "web"},
        ]}
        body = github_release_notes.render("v0.6.5", release, [], "example/app")
        self.assertIn("**Home** — Find apps faster.", body)
        self.assertIn("**Lock** (Web) — Close the last tab.", body)
        with self.assertRaises(ValueError):
            github_release_notes.render("v0.6.6", release, [], "example/app")
        release["items"] = []
        fallback = github_release_notes.render("v0.6.5", release, [{"version": "0.6.4"}], "example/app")
        self.assertIn("github.com/example/app/compare/v0.6.4...v0.6.5", fallback)

    def test_collects_pr_notes_once_and_in_order(self):
        notes = [{"icon": "apps", "title": name, "detail": "Works offline.", "platform": "web"} for name in ("First", "Second")]
        for i in (1, 0):
            self.write(f"gui/changes/next/{i}-apps.json", json.dumps(notes[i]))
        current = self.root / "gui/changes/current.json"
        history = current.with_name("history.json")
        original = json.loads(current.read_text())
        # Simulate a retry after only the history write completed.
        history.write_text(json.dumps([original]))
        for version in ("0.2.124", "0.2.124", "0.2.125"):
            result = self.bump(version)
            self.assertEqual(result.returncode, 0, result.stderr)
            entry = json.loads(current.read_text())
            date.fromisoformat(entry["date"])
            self.assertEqual(entry["version"], version)
            if version == "0.2.124":
                self.assertEqual(entry["items"], notes)
                self.assertEqual(json.loads(history.read_text()), [original])
                collected = entry
            else:
                self.assertEqual(entry["items"], [])
                self.assertEqual(json.loads(history.read_text()), [collected, original])

    def test_invalid_note_keeps_previous_and_pending_notes(self):
        self.write("gui/changes/next/invalid.json", '{"icon": "apps"}')
        self.assertNotEqual(self.bump("0.2.124").returncode, 0)
        self.assertTrue((self.root / "gui/changes/next/invalid.json").exists())
        self.assertEqual(json.loads((self.root / "gui/changes/current.json").read_text())["version"], "0.2.123")
        self.assertEqual(json.loads((self.root / "gui/changes/history.json").read_text()), [])

    def test_collect_rejects_an_archived_version(self):
        current = self.root / "gui/changes/current.json"
        original = current.read_text()
        self.write("gui/changes/history.json", '[{"version":"0.2.122","date":"2025-12-31","items":[]}]')
        result = self.bump("0.2.122")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("already in the timeline", result.stderr)
        self.assertEqual(current.read_text(), original)

    def test_root_resolution_failure_stops_release(self):
        (self.root / "crates/graph/Cargo.toml").unlink()
        result = self.bump("0.2.124")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("ok", result.stdout.splitlines())

    def test_subworkspace_resolution_failure_stops_release(self):
        with (self.root / "node/Cargo.toml").open("a", encoding="utf-8") as manifest:
            manifest.write('missing = { path = "../missing" }\n')
        result = self.bump("0.2.124")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("ok", result.stdout.splitlines())


if __name__ == "__main__":
    unittest.main()
