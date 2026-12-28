# Contributing to AllMyStuff

Thank you for helping make AllMyStuff more reliable and easier to use.

Start with the [README](README.md) for the product, the
[documentation map](docs/README.md) for the right guide, and
[ARCHITECTURE.md](ARCHITECTURE.md) when you need process or crate boundaries.

## Quick start

Install [`just`](https://just.systems), then:

```sh
just setup
just dev
```

`just setup` installs the development prerequisites for the current platform.
`just dev` builds the node sidecar, installs the front-end packages, and runs
the Tauri app with hot reload. The pinned MyOwnMesh runtime is prepared as part
of the build.

The toolchain is:

- Rust stable, pinned by `rust-toolchain.toml`.
- The node and desktop/mobile shell workspaces require Rust 1.95 or later for
  the embedded SMB server; the root model workspace retains its own minimum.
- Node 22 and pnpm 10 for the Svelte front end.
- Tauri's native webview and audio dependencies.
- Xcode command-line tools on macOS, WebView2 and MSVC on Windows, or the
  WebKitGTK, GTK, Soup, and ALSA development libraries on Linux.

## Repository workflow

The `justfile` is the supported interface for routine repository work:

```sh
just build                # build the root Rust workspace
just dev                  # run the complete desktop app with hot reload
just serve                # run the node headless from source
just term Studio-PC       # open AMSTerm from source
just check                # run the root, node, and GUI checks
just gui-build            # build the native desktop bundle
```

**Protect your work.** Use ordinary Git commands to update a checkout with
local changes. Both `just pull` and `just checkout main` reset tracked files
before updating. Use them only when you intend to discard those edits.

Use `just restart` when a development node or mesh daemon survived a previous
run. It stops this machine's local stack and starts `just dev` again.

## Repository layout

| Path | Purpose |
|---|---|
| `crates/` | Shared, lightweight Rust model, protocol, inventory, updater, terminal, service, and support crates. |
| `node/` | The full node engine and `allmystuff-serve` binary. It owns sessions, media, input, terminals, files, drives, sites, KVM integration, and the node control socket. |
| `gui/src/` | The shared Svelte interface for the desktop, native mobile shells, and web app. |
| [Browser build](gui/BROWSER.md) | The web app, shared Rust compiled to WebAssembly, and browser-specific adapters. |
| `gui/src-tauri/` | The desktop Tauri shell. It is a client of the node control socket. |
| `gui/mobile/` | The mobile Tauri shell. It embeds the capture-less node and mesh runtime because mobile platforms cannot spawn the desktop sidecars. |
| `scripts/` | Installation, release, pin synchronization, and development helpers. |

The root, node, desktop Tauri, and mobile directories are separate Cargo
workspaces. This keeps the ordinary library build fast and prevents native
media and webview dependencies from leaking into every command.

## Documentation

[The guide directory](docs/README.md) connects each desktop or web task to
its illustrated website guide. Edit the instructions in the linked chapter.
Keep existing heading links working when reorganizing a guide. For a moved
section, leave a named anchor and a link to its new home.

Run `python scripts/check-docs.py` to check relative Markdown links, images
and headings. Add `--website ../allmystuff.works` to check both directions
against a website checkout. The documentation workflow checks the published
website branch, so keep any headings it still uses.
If you change the task table between the website guide markers,
run `python scripts/sync_navigation.py --ams ../AllMyStuff` in the website
checkout and submit the regenerated pages there. Merge the AMS changes first
so the published site can link to them.

## Focused checks

```sh
just fmt-check       # root Rust formatting
just lint            # root workspace Clippy
just test            # root workspace tests
just node-check      # node formatting, Clippy, and tests
just gui-check       # front-end tests, typecheck, and production build
```

Run the narrowest relevant check while working. Run `just check` before
publishing a change that crosses workspaces or changes shared protocol types.

Every pull request runs:

- Root Rust checks on Linux, macOS, and Windows.
- Node checks on Linux, macOS, and Windows.
- Desktop Tauri backend checks on Linux, macOS, and Windows.
- Front-end tests, typechecking, and production build.
- Android compilation for the mobile configuration.

The workflow definitions under `.github/workflows/` are the authority when
this summary and CI ever disagree.

The Windows and Linux x64 builders share a Windows host through WSL.
CI and release builds use GitHub-hosted runners for both when the probe
cannot confirm at least 24 GiB of available Windows commit. This measures
how much more memory Windows can promise to processes, which can be low
even with free RAM. The Mac is independent. Check the **builders / select**
summary for the routing decision. To isolate a runner issue, run **CI**
manually with **Use GitHub-hosted runners for every job** enabled.

## Run command-line tools from source

```sh
cargo run -p allmystuff-cli -- scan
cargo run -p allmystuff-cli -- capabilities
cargo run -p allmystuff-term --bin amst -- --list
cargo run --manifest-path node/Cargo.toml --bin allmystuff-serve
```

Installed command behavior belongs in [Using AllMyStuff](docs/USING-ALLMYSTUFF.md),
not in this contributor guide.

## Work with a local MyOwnMesh checkout

The app normally uses the release pinned in `.myownmesh-rev`. During mesh
development, set `MYOWNMESH_BIN` to a specific local binary or build a sibling
`../MyOwnMesh` checkout. The build and runtime prefer those explicit
development sources.

Set `ALLMYSTUFF_SKIP_SIDECAR=1` only for an intentional offline or
externally-managed development run.

When changing a suite pin, run:

```sh
just pin-locks
```

That updates the Cargo locks represented by pin files and verifies that the
resolved revisions agree.

## Package the agent skill

Keep [SKILL.md](skills/allmystuff/SKILL.md) focused on decisions shared by
all tasks. Edit the relevant [guide](skills/allmystuff/references) for a
specific workflow. Link every guide directly from the entry point with a
relative `references/name.md` link and include its filename in `GUIDES` in
`gui/src-tauri/src/agent_skills.rs`. The desktop installer embeds these
guides. Both GitHub marketplaces point at `./skills`. The website mirrors
the entry point alone, so keep the public raw source fallback usable.
Keep the common metadata in both plugin manifests in sync.

Run from the repository root with Python 3.11 or newer.

```sh
python3 -B scripts/package_skill.tests.py
python3 scripts/package_skill.py
cargo build --locked -p allmystuff-cli
python3 -B scripts/package_skill_cli.py target/debug/allmystuff target/agent-skill/allmystuff-skill-*.zip
```

The build produces three ZIPs and SHA-256 checksums under
`target/agent-skill/`. On a pull request, download the `release-agent-skill`
artifact from **Agent skill** to inspect the same packages. Extract that outer
artifact first. The CLI check uses a temporary directory and only offline
commands. Run it against one matching ZIP. On Windows supply the full ZIP
filename and use `allmystuff.exe`. The CLI unit tests also check documented
app verbs and flags. The GUI tests import the connection app example and
check that desktop installation preserves existing edits.

| ZIP | Use |
| --- | --- |
| `allmystuff-skill-<version>.zip` | Extract into an agent's skills directory. |
| `allmystuff-claude-<version>.zip` | Extract and run `claude plugin validate --strict <directory>`. Test with `claude --plugin-dir <directory>`. |
| `allmystuff-openai-<version>.zip` | Upload the intact ZIP for [OpenAI review](https://developers.openai.com/plugins/deploy/submission). It requests local execution because the skill uses the local app and CLI. |

To check the repository marketplaces before merging, follow the
[plugin instructions](docs/USING-ALLMYSTUFF.md#install-from-an-agent) in
a disposable profile. Substitute `./` for `mrjeeves/AllMyStuff` from the
checkout root. Confirm the agent loads one skill and can explain setup
without installing anything. Check that merely listing a device grants
no new access. Keep review data separate from personal devices.

The [Claude directory](https://claude.ai/directory/manage) uses the public
plugin source. Submit from the merged repository. Publishing an AMS release
doesn't submit changes to either directory.

## Release

### Add to What’s changed

For a user-visible change, add a separate `gui/changes/next/<topic>.json` file
in your PR. Use a descriptive filename and write one short, actionable item.
An optional numeric filename prefix controls the order. For example,
`gui/changes/next/20-chat-files.json` could contain

```json
{
  "icon": "rooms",
  "title": "Download attachments across meshes",
  "detail": "Chat can fetch files through the computer that delivered the message."
}
```

Use an [icon from the release script](scripts/release_notes.py). Optional
`"platform"` values are `desktop`, `web` and `mobile` (native phone app).
Omit it for all three. Titles allow 70 characters and details allow 240.
Run `python3 scripts/bump-version.tests.py` to check the entries.

`just release` moves the previous release into `gui/changes/history.json`,
collects the new files into `gui/changes/current.json` and records the UTC
date of the version bump. Keep version numbers out of individual notes.
The browser build also exports the same published entries to
`assets/releases.json` for the website. Pending notes stay out of both views.

The timeline through 0.6.4 uses GitHub publication dates in UTC. Earlier
summaries describe highlights from the changes between consecutive public
releases. A tag without a public release belongs to the next published version.
When correcting an entry, check the two tags with
`git log --first-parent v0.6.2..v0.6.3` and review the relevant PRs.
Set `"milestone": true` on a release in the archive to include it in the
short tour of major changes.

### Cut a release

Maintainers cut a release from a clean, current branch on macOS or Linux:

```sh
just release 1.2.3
```

The recipe updates workspace and plugin versions and represented locks, commits the
release, pushes it, and pushes the version tag. The tag starts the release
workflow. Do not create a second release or manually push another tag for the
same version. The release workflow attaches the skill ZIPs and their checksums
alongside the app downloads. It also covers these ZIPs in the existing signing step.

Release-key setup is documented in [RELEASE-SIGNING.md](RELEASE-SIGNING.md).

## Conventions

- Keep Rust formatted and Clippy-clean with warnings denied.
- Keep the Rust and TypeScript graph and authorization models in sync.
- Add fixture tests for parsers and platform-specific system formats.
- Preserve one-way authorization semantics. Visibility is not permission.
- Prefer a focused document and a link over copying the same explanation into
  several files.
- Match the surrounding naming and comment density.

For changes that affect user-visible behavior, update the
[user guide](docs/USING-ALLMYSTUFF.md) or README in the same pull request.
