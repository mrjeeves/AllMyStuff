"""Collect independent PR notes into the release bundled with every AMS UI."""

from datetime import datetime, timezone
import json
from pathlib import Path
import sys

CHANGES = Path(__file__).resolve().parents[1] / "gui" / "changes"
ICONS = {"apps", "bell", "claim", "devices", "files", "home", "mesh", "performance",
         "remote", "rooms", "settings", "shield", "sharing", "sites", "support", "terminal"}


def validate(note, path):
    if not isinstance(note, dict) or note.keys() - {"icon", "title", "detail", "platform"}:
        raise ValueError(f"{path}: expected icon, title, detail and optional platform")
    if note.get("icon") not in ICONS or note.get("platform", "all") not in ("all", "desktop", "web", "mobile"):
        raise ValueError(f"{path}: unknown icon or platform")
    for key, limit in (("title", 70), ("detail", 240)):
        text = note.get(key)
        if not isinstance(text, str) or not text.strip() or len(text) > limit or "\n" in text:
            raise ValueError(f"{path}: {key} must be one line of 1–{limit} characters")
    return note


def pending():
    return {p: validate(json.loads(p.read_text(encoding="utf-8")), p)
            for p in sorted((CHANGES / "next").glob("*.json"))}


def collect(version):
    notes = pending()
    current = CHANGES / "current.json"
    history = CHANGES / "history.json"
    previous = json.loads(current.read_text(encoding="utf-8"))
    # A retry after a failed pin check must keep the already collected notes.
    if previous["version"] == version:
        if notes:
            raise ValueError(f"Already collected notes for {version}. Bump to a new release.")
        return
    archive = json.loads(history.read_text(encoding="utf-8"))
    if any(entry["version"] == version for entry in archive):
        raise ValueError(f"Release {version} is already in the timeline.")
    # Write the archive first. If interrupted between writes, a retry can
    # recognize the intact previous entry without adding a second copy.
    if not archive or archive[0] != previous:
        write_json(history, [previous, *archive])
    write_json(current, {
        "version": version,
        "date": datetime.now(timezone.utc).date().isoformat(),
        "items": list(notes.values()),
    })
    for path in notes:
        path.unlink()


def write_json(path, data):
    temp = path.with_suffix(".json.tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


if __name__ == "__main__":
    collect(sys.argv[1])
