"""Check release archives and fail closed on invalid metadata. Run with Python 3.11+."""

import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from package_skill import ROOT, SKILL, build, packages


class SkillTests(unittest.TestCase):
    def test_archives(self):
        version, _ = packages(ROOT)
        with TemporaryDirectory() as temp:
            out = Path(temp)
            build(ROOT, out, f"v{version}")
            first = {p.name: p.read_bytes() for p in out.iterdir()}
            build(ROOT, out)
            self.assertEqual(first, {p.name: p.read_bytes() for p in out.iterdir()})
            self.assertEqual(len(first), 6)
            layouts = {
                "skill": {"allmystuff/SKILL.md", "allmystuff/LICENSE"},
                "claude": {SKILL, "LICENSE", ".claude-plugin/plugin.json"},
                "openai": {SKILL, "LICENSE", "plugin.json", "assets/icon.png"},
            }
            for kind, paths in layouts.items():
                archive = out / f"allmystuff-{kind}-{version}.zip"
                digest = hashlib.sha256(archive.read_bytes()).hexdigest()
                self.assertEqual(first[archive.name + ".sha256"], f"{digest}  {archive.name}\n".encode())
                with ZipFile(archive) as z:
                    self.assertCountEqual(z.namelist(), paths)
                    skill = next(p for p in paths if p.endswith("SKILL.md"))
                    self.assertEqual(z.read(skill).decode(), (ROOT / SKILL).read_text(encoding="utf-8"))
                    if kind != "skill":
                        data = json.loads(z.read(next(p for p in paths if p.endswith("plugin.json"))))
                        self.assertEqual(data["version"], version)
                        self.assertNotIn("skills", data)  # Discover the standard skills/ folder.
                    if kind == "openai":
                        ext = data["extensions"]["com.openai"]
                        self.assertIs(ext["requires_local_executor"], True)
                        for field in ("logo", "composerIcon"):
                            self.assertIn(ext["interface"][field].removeprefix("./"), paths)

    def test_wrong_release_tag(self):
        with self.assertRaisesRegex(ValueError, "Expected tag"):
            packages(ROOT, "v0.0.0-invalid")

    def test_metadata_drift(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            files = ["Cargo.toml", SKILL, "skills/.claude-plugin/plugin.json",
                     "skills/.codex-plugin/plugin.json", ".claude-plugin/marketplace.json",
                     ".agents/plugins/marketplace.json"]
            for file in files:
                (root / file).parent.mkdir(parents=True, exist_ok=True)
                (root / file).write_bytes((ROOT / file).read_bytes())
            for file, field, value in (
                ("skills/.codex-plugin/plugin.json", "skills", "./"),
                ("skills/.claude-plugin/plugin.json", "version", "0.0.0-invalid"),
                (".agents/plugins/marketplace.json", "name", "another-catalog"),
            ):
                with self.subTest(field=field):
                    source = (ROOT / file).read_bytes()
                    (root / file).write_text(json.dumps({**json.loads(source), field: value}))
                    with self.assertRaises(ValueError):
                        packages(root)
                    (root / file).write_bytes(source)
            (root / SKILL).write_text("---\nname: allmystuff\ndescription: \n---\nBody")
            with self.assertRaisesRegex(ValueError, "description"):
                packages(root)


if __name__ == "__main__":
    unittest.main()
