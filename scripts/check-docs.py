"""Check repository Markdown, including headings and hand-written bookmark targets."""
from __future__ import annotations

import argparse
import re
from html import unescape
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
TAG = re.compile(r'<(?:a|img|source)\s+[^>]*?(?:href|src|srcset)="([^"]+)"')
MARKDOWN = re.compile(r'\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)')
ANCHOR = re.compile(r'<a\s+(?:id|name)="([^"]+)"')


def prose(text: str):
    fence = None
    for number, line in enumerate(text.splitlines(), 1):
        marker = re.match(r"^ {0,3}(\x60{3,}|~{3,})", line)
        if marker and (not fence or marker[1].startswith(fence)):
            fence = None if fence else marker[1]
        elif not fence:
            yield number, line


def anchors(text: str) -> set[str]:
    names = set()
    for _, line in prose(text):
        names.update(ANCHOR.findall(line))
        title = re.match(r"^#{1,6}\s+(.+?)\s*$", line)
        if title:
            label = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", title[1])
            slug = re.sub(r"[^\w -]", "", unescape(label).lower()).replace(" ", "-")
            name, index = slug, 0
            while name in names:
                index += 1
                name = f"{slug}-{index}"
            names.add(name)
    return names


def documents():
    yield from ROOT.glob("*.md")
    for folder in ("docs", "contract-fixtures", "skills/allmystuff"):
        yield from (ROOT / folder).rglob("*.md")
    for pattern in ("*.md", "examples/*/*.md", "prototypes/*/*.md", "src-tauri/icons/*.md"):
        yield from (ROOT / "gui").glob(pattern)


def website_links(website: Path, ids: dict[Path, set[str]], errors: list[str]) -> int:
    # Tagged documentation belongs to its own release. Only links to main
    # should move with this checkout.
    source = "https://github.com/mrjeeves/AllMyStuff/blob/main/"
    count = 0
    for page in website.rglob("*.html"):
        text = page.read_text(encoding="utf-8")
        for href in TAG.findall(text):
            if not href.startswith(source):
                continue
            count += 1
            link = urlsplit(href[len(source):])
            target = (ROOT / unquote(link.path)).resolve()
            if not target.is_relative_to(ROOT) or not target.is_file():
                errors.append(f"{page.relative_to(website)}: missing AMS file {href}")
            elif link.fragment and target in ids and unquote(link.fragment) not in ids[target]:
                errors.append(f"{page.relative_to(website)}: missing AMS heading {href}")
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--website", type=Path, help="Also check links to and from an allmystuff.works checkout.")
    website = parser.parse_args().website
    if website:
        website = website.resolve()
        if not (website / "index.html").is_file():
            parser.error("Expected a website checkout containing index.html.")
    files = {p: p.read_text(encoding="utf-8") for p in documents()}
    ids = {p: anchors(text) for p, text in files.items()}
    count = 0
    errors = []
    cross_links = website_links(website, ids, errors) if website else 0
    for page, text in files.items():
        for number, line in prose(text):
            for href in MARKDOWN.findall(line) + TAG.findall(line):
                link = urlsplit(href)
                if website and link.hostname == "allmystuff.works":
                    cross_links += 1
                    path = (website / unquote(link.path.lstrip("/"))).resolve()
                    if path.is_dir():
                        path /= "index.html"
                    if not path.is_relative_to(website) or not path.is_file():
                        errors.append(f"{page.relative_to(ROOT)}:{number}: missing site page {href}")
                    elif link.fragment and path.suffix == ".html" and path != website / "app/index.html":
                        fragment = unquote(link.fragment)
                        if f'id="{fragment}"' not in path.read_text(encoding="utf-8"):
                            errors.append(f"{page.relative_to(ROOT)}:{number}: missing site section {href}")
                    continue
                if link.scheme or link.netloc:
                    continue
                count += 1
                base = ROOT if link.path.startswith("/") else page.parent
                target = (base / unquote(link.path.lstrip("/"))).resolve() if link.path else page
                fragment = unquote(link.fragment)
                if not target.is_relative_to(ROOT) or not target.exists():
                    error = "missing file"
                elif fragment and target in ids and fragment not in ids[target]:
                    error = "missing heading"
                else:
                    continue
                errors.append(f"{page.relative_to(ROOT)}:{number}: {error} {href}")
    if errors:
        print("\n".join(errors))
        return 1
    print(f"Checked {count} local references in {len(files)} Markdown files.")
    if website:
        print(f"Checked {cross_links} links between AMS and the website.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
