"""Check release archives and fail closed on invalid metadata. Run with Python 3.11+."""

import hashlib
import json
import re
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from package_skill import GUIDES, ROOT, SKILL, build, guides, packages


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
            sources = [ROOT / SKILL, *(ROOT / GUIDES).glob("*.md")]
            layouts = {
                "skill": {"allmystuff/LICENSE"},
                "claude": {"LICENSE", ".claude-plugin/plugin.json"},
                "openai": {"LICENSE", "plugin.json", "assets/icon.png"},
            }
            for kind, paths in layouts.items():
                base = ROOT / "skills" if kind == "skill" else ROOT
                documents = {p.relative_to(base).as_posix(): p.read_text(encoding="utf-8")
                             for p in sources}
                paths.update(documents)
                archive = out / f"allmystuff-{kind}-{version}.zip"
                digest = hashlib.sha256(archive.read_bytes()).hexdigest()
                self.assertEqual(first[archive.name + ".sha256"], f"{digest}  {archive.name}\n".encode())
                with ZipFile(archive) as z:
                    self.assertCountEqual(z.namelist(), paths)
                    for path, text in documents.items():
                        self.assertEqual(z.read(path).decode(), text)
                    if kind != "skill":
                        data = json.loads(z.read(next(p for p in paths if p.endswith("plugin.json"))))
                        self.assertEqual(data["version"], version)
                        self.assertNotIn("skills", data)  # Discover the standard skills/ folder.
                    if kind == "openai":
                        ext = data["extensions"]["com.openai"]
                        self.assertIs(ext["requires_local_executor"], True)
                        for field in ("logo", "composerIcon"):
                            self.assertIn(ext["interface"][field].removeprefix("./"), paths)

    def test_skill_routes_reach_packaged_guides_and_documented_sections(self):
        # Follow the actual bundle. A link from one guide to another must
        # still work when the plugin is installed without a repo checkout.
        _, bundles = packages(ROOT)
        files = bundles["skill"]
        prefix = "https://github.com/mrjeeves/AllMyStuff/blob/"
        for origin, payload in files.items():
            if not origin.endswith(".md"):
                continue
            links = re.findall(r"\]\(([^)]+)\)", payload.decode())
            if origin.startswith("allmystuff/references/"):
                self.assertTrue(any(link.startswith(prefix) for link in links),
                                f"{origin} needs a link to the AMS documentation")
            for link in links:
                with self.subTest(origin=origin, link=link):
                    path, _, anchor = link.partition("#")
                    if path.startswith(prefix):
                        # Validate the repo-relative path and heading in this
                        # checkout. No network or moving default branch needed.
                        _, _, target = path.removeprefix(prefix).partition("/")
                        document = (ROOT / target).read_text(encoding="utf-8")
                    elif path.startswith("https://"):
                        continue
                    else:
                        target = (Path(origin).parent / path).as_posix() if path else origin
                        self.assertIn(target, files)
                        document = files[target].decode()
                    if anchor:
                        headings = re.findall(r"^#{1,6} +(.+)$", document, re.MULTILINE)
                        slugs = {re.sub(r"[^\w -]", "", h.lower().strip()).replace(" ", "-")
                                 for h in headings}
                        self.assertIn(anchor, slugs, f"Missing heading for {link} in {origin}")

    def test_reference_boundaries(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            ref = root / GUIDES / "example.md"
            ref.parent.mkdir(parents=True)
            ref.write_bytes(b"# Example\r\n")
            ref.with_suffix(".bak").write_bytes(b"private working copy")
            body = "[Guide](references/example.md)"
            self.assertEqual(guides(root, body), {"references/example.md": b"# Example\n"})
            for extra in ("references/../SKILL.md", "references/missing.md", "/tmp/other.md",
                          "references/example.bak", "references/sub/nested.md"):
                with self.subTest(link=extra), self.assertRaises(ValueError):
                    guides(root, body + f" [Broken]({extra})")
            orphan = ref.with_name("orphan.md")
            orphan.write_text("Unlisted")
            with self.assertRaisesRegex(ValueError, "Unlinked"):
                guides(root, body)
            ref.write_text(" ")
            with self.assertRaisesRegex(ValueError, "Empty"):
                guides(root, body)

    def test_wrong_release_tag(self):
        with self.assertRaisesRegex(ValueError, "Expected tag"):
            packages(ROOT, "v0.0.0-invalid")

    def test_metadata_drift(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            copytree(ROOT / GUIDES, root / GUIDES)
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
