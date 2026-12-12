<div align="center">

<img src="docs/design/logo.png" width="104" alt="AllMyStuff logo" />

# AllMyStuff

**Everything you own, wired together.**

Remote control, files, terminals, local services, and hardware KVMs in one app.

[Download AllMyStuff](https://allmystuff.works/download/) · [User guide](docs/USING-ALLMYSTUFF.md) · [Use the agent skill](#use-allmystuff-from-codex)

[![Release](https://img.shields.io/github/v/release/mrjeeves/AllMyStuff?label=release&color=success)](https://github.com/mrjeeves/AllMyStuff/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows-informational.svg)](#install)
[![Built on MyOwnMesh](https://img.shields.io/badge/mesh-MyOwnMesh-6c5ce7.svg)](https://github.com/mrjeeves/MyOwnMesh)

<img src="docs/design/allmystuff-app.svg" width="720" alt="AllMyStuff device graph showing computers and KVMs with controls for remote access, files, drives, and power" />

</div>

AllMyStuff connects the computers you own and the resources people share with
you. Control a remote screen, open a shell, work with a mapped folder in your
native file manager, or connect to a local service from another device.

Start in **Tasks** to find a computer, open files, or connect to a service.
Customize **Quick access** to keep your favorite shortcuts close at hand.
Explore individual tools in **Features** or inspect connections on the
**Devices** graph. AllMyStuff remembers the view you choose.

Your data stays on your devices. Connections use end-to-end encrypted
[MyOwnMesh](https://github.com/mrjeeves/MyOwnMesh) routes. Peers connect directly
when possible and use an authenticated relay when a firewall or network blocks
the direct path.

AllMyStuff is free, open source, and runs on macOS, Linux, and Windows.

## Install

Download the installer for your operating system or install from a terminal.

**macOS and Linux**

```sh
curl -fsSL https://allmystuff.works/install.sh | sh
```

**Windows**

```powershell
irm https://allmystuff.works/install.ps1 | iex
```

The installer verifies the release, installs the desktop app and command-line
tools, and brings the pinned MyOwnMesh runtime with it. The
[releases page](https://github.com/mrjeeves/AllMyStuff/releases) has Windows
`.exe` installers, macOS `.dmg` images, Linux `.deb`, `.rpm`, and
`.AppImage` packages, and portable archives.

On Windows, both the PowerShell script and native `.exe` installer initially
default to `%LOCALAPPDATA%\AllMyStuff`. Pass `-Prefix` to the script or choose
another folder in the native installer for a separate installation.

## Your first fleet

1. Install and open AllMyStuff on both computers. On the first one, use the
   first-run tour or open **Features → Private networking**, enter your
   **Fleet Owner Name**, and choose **Start fleet**.
2. On the computer you want to add, choose **Make claimable** on its
   **This Device** card. Keep both computers on the same local network.
3. Back on the first computer, open **Private networking** and choose **Claim**
   beside the device under **Ready to claim**. The device moves to **Your devices**
   once the claim is confirmed.

Once claimed, a device can connect to the fleet from another network. Start
with the **Remote control**, **Terminal**, or **Files** tile. Devices on
different networks can also be added with a remote claim ID.

For task-by-task walkthroughs, see [Using AllMyStuff](docs/USING-ALLMYSTUFF.md).
The [documentation map](docs/README.md) separates user help from contributor,
architecture, and maintainer material.

## What it does

| Feature | What you can do |
| --- | --- |
| [Remote control](docs/USING-ALLMYSTUFF.md#remote-control) | Control shared displays, pop out monitors, and manage [hardware KVM](docs/USING-ALLMYSTUFF.md#kvms) video, power, and install media. |
| [Private networking](docs/USING-ALLMYSTUFF.md#meshes) | Claim devices and manage venues, meshes, and your fleet. |
| [Always On](docs/USING-ALLMYSTUFF.md#always-on) | Run the node in the background so authorized devices can connect after the app quits. |
| [Support](docs/USING-ALLMYSTUFF.md#support) | Give or receive remote help using a support number and the recipient's approval. |
| [Sites](docs/USING-ALLMYSTUFF.md#sites) | Reach an authorized web service or other TCP service through a saved local address. |
| [Mapped drives](docs/USING-ALLMYSTUFF.md#map-a-drive-or-folder) | Use an authorized folder as a Windows drive letter or a macOS or Linux mount. |
| [Files](docs/USING-ALLMYSTUFF.md#files-and-drives) | Browse Fleetfiles across your devices, fetch files on demand, and restore earlier versions. |
| [Terminal](#amsterm) | Open a shell on another device or attach to an existing terminal session. |
| [Sharing](docs/USING-ALLMYSTUFF.md#share-with-another-person) | Grant a person or fleet access to specific files, displays, or other capabilities. |
| [Rooms](docs/USING-ALLMYSTUFF.md#rooms) | Collaborate in a shared session with chat, screens, cameras, audio, and files. |
| [Agents](#use-allmystuff-from-codex) | Give an agent the AllMyStuff skill and ask it to set up or use your devices. |
| [Performance](docs/USING-ALLMYSTUFF.md#performance) | See CPU, memory, I/O, and mesh traffic for AllMyStuff and MyOwnMesh on this device. |

The detailed native-drive and KVM media behavior is documented in
[Native drive mapping over the mesh](docs/DRIVE-MAPPING.md).

## Fleets, meshes, shares, and rooms

| Concept | What it means |
|---|---|
| **Venue** | Virtual places for devices to gather and signal to each other. |
| **Mesh** | Signal names that devices gather under at venues. |
| **Fleet** | Private mesh for your personal devices to find each other across venues. Membership carries an owner, manager, or member role. |
| **Share** | A one-way permission from one person to another for specific capabilities. |
| **Room** | A shared session where invited members can use only the capabilities offered to that room. |

Fleet membership, sharing, room permissions, and support consent determine
what you can do with the devices you discover.

## AMSTerm

`amst` comes with AllMyStuff and opens a mesh terminal from the command line:

```sh
amst                         # a shell on this machine
amst Tracy-Laptop            # a new shell on another fleet machine
amst Tracy-Laptop --sessions # list its open terminal sessions
amst Tracy-Laptop --attach term-3
```

On Windows, the installer also adds an AMSTerm launcher, shortcuts, and an
**AMSTerm here** folder menu. If this machine's node is not running, `amst`
starts the desktop app or the installed headless node as appropriate.

### Use AllMyStuff from Codex

Open **Features → Agents** to install the skill for an agent on this device
or copy its setup prompt. If AllMyStuff is new to you, you can start with the
skill. Ask Codex to use `$skill-installer` with the
[AllMyStuff skill](https://github.com/mrjeeves/AllMyStuff/tree/main/skills/allmystuff).

> Use $allmystuff to set up this computer so I can access files on my studio PC.

The skill also covers remote control, terminals, drive mapping, Sites, and
Rooms. See the [Agents guide](docs/USING-ALLMYSTUFF.md#agents) for both setup paths.

## Headless machines

Run a server, build machine, or other computer without the desktop interface:

```sh
allmystuff serve
```

Install the service to keep the node running in the background:

```sh
allmystuff service install
```

The desktop app and `allmystuff serve` use the same node engine. See
[Headless machines](docs/USING-ALLMYSTUFF.md#headless-machines) for terminal-only
installation and [Always On](docs/USING-ALLMYSTUFF.md#always-on) for startup
behavior on each operating system.

## How it works

AllMyStuff is written in Rust with a [Tauri](https://tauri.app) and
[Svelte](https://svelte.dev) desktop interface. Its node engine owns device
inventory, authorization, sessions, media, input, terminals, files, drive
mapping, sites, KVM integration, and the local control API. MyOwnMesh provides
identity, discovery, encrypted transport, and relay fallback.

The graph model and protocol live in shared Rust crates. The desktop app and
headless node use those same crates, while the UI mirrors the state it needs to
stay responsive.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the crate map, data flow, and
persistent-state layout.

## Project status

AllMyStuff is under active development and ships frequent releases. The
desktop app and headless node are built and tested on macOS, Linux, and Windows.
The mobile client has a runnable Tauri shell and shared core, but device
validation and store releases are still in progress. See
[docs/MOBILE.md](docs/MOBILE.md) for its current state.

Please use [GitHub Issues](https://github.com/mrjeeves/AllMyStuff/issues) for
reproducible bugs and feature requests.

## Build from source

Install [`just`](https://just.systems), then:

```sh
just setup       # install development prerequisites
just dev         # run the complete desktop app with hot reload
just check       # run the library, node, and front-end checks
just gui-build   # build the native desktop bundle
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for platform requirements, CLI details,
and the repository workflow.

## License

[MIT](LICENSE)
