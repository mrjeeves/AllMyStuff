"""Render the tagged in-app timeline for GitHub without consuming pending notes."""

import json
import sys

from release_notes import CHANGES, validate


def render(tag, release, history, repository):
    if tag != "v" + release["version"]:
        raise ValueError(f"What's changed is for {release['version']}, expected {tag}")
    lines = []
    for item in release["items"]:
        note = validate(item, tag)
        platform = note.get("platform", "all")
        suffix = "" if platform == "all" else f" ({platform.capitalize()})"
        lines.append(f"- **{note['title']}**{suffix} — {note['detail']}")
    if not lines:
        # A maintenance tag may contain no user-facing PR notes. Give people
        # a useful comparison even when GitHub finds no merged PRs either.
        previous = "v" + history[0]["version"]
        return f"[Changes since {previous}](https://github.com/{repository}/compare/{previous}...{tag})"
    return "## What’s changed\n\n" + "\n".join(lines)


if __name__ == "__main__":
    current = json.loads((CHANGES / "current.json").read_text(encoding="utf-8"))
    history = json.loads((CHANGES / "history.json").read_text(encoding="utf-8"))
    print(render(sys.argv[1], current, history, sys.argv[2]))
