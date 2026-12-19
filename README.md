<div align="center">

# AllMyStuff

**Your computers, one tap away.**

Free, open-source remote desktop for home and work.<br>
Control your computer, grab a file, or open a terminal from your phone’s browser.

**[Open the web app](https://allmystuff.works/app/)** · [Get the desktop app](https://allmystuff.works/download/) · [User guide](docs/USING-ALLMYSTUFF.md) · [Agent skill](#use-allmystuff-from-codex)

<a href="https://allmystuff.works/app/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/design/remote-access.svg#still">
    <img src="docs/design/remote-access.svg" width="900" alt="Open AllMyStuff in your browser. A phone browses files while a laptop connects to a desktop over an encrypted link.">
  </picture>
</a>

[![Release](https://img.shields.io/github/v/release/mrjeeves/AllMyStuff?label=release&color=success)](https://github.com/mrjeeves/AllMyStuff/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows-informational.svg)](#install)
[![Built on MyOwnMesh](https://img.shields.io/badge/mesh-MyOwnMesh-8b8bff.svg)](https://github.com/mrjeeves/MyOwnMesh)

</div>

> **[Connect on your own infrastructure](#how-it-works)** with
> [hybrid post-quantum key exchange](#hybrid-post-quantum-key-exchange)
> on compatible data links. Free for home and work.

## Get started

**On your iPhone, Android phone, or laptop**, open [allmystuff.works/app](https://allmystuff.works/app/).
Use it in a tab or add it to your Home Screen. If you plan to use the Home
Screen icon, open it before pairing. It can have its own device identity.

**On the computer you want to reach**, [install AllMyStuff](#install) for
Windows, macOS, or Linux. Enable [Always On](docs/USING-ALLMYSTUFF.md#always-on)
to keep it reachable when you close the app.

Start on **Overview**. Press **/** to search for a device, file location,
or task. Pin the ones you use most in **Quick access**. Choose **Devices**
in the sidebar to see the [device graph](docs/design/allmystuff-app.svg).

| What do you want to do? | Where to start |
| --- | --- |
| Reach a computer from your phone | [Connect your browser](#connect-your-browser), then open **Remote control**, **Files & drives**, or **Terminal**. |
| Connect two computers you own | [Start a fleet](#your-first-fleet), then claim the second computer. |
| Give someone ongoing access to a folder or screen | In [Sharing](docs/USING-ALLMYSTUFF.md#share-with-another-person), choose a fleet you can reach over a shared mesh or connect by number. Select items on your device rows. |
| Get help with this computer | Give a trusted helper your nine-digit [Connect Number](docs/USING-ALLMYSTUFF.md#support) and review their request. |

Open **Chat** and pick a fleet on a shared mesh to start a conversation.
If you can’t see each other, connect by number in Chat or Sharing.
Read [Chat security and compatibility](docs/CHAT.md) before upgrading an
existing profile to encrypted Chat. Both ends need the new protocol.
Entering that number in Support requests a help session instead.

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

## Connect your browser

1. **On your PC**, choose **Start a fleet**. If you're past setup, choose
   **Overview → Add device → Phone or tablet** on the computer that owns your fleet.
2. **On your phone**, scan the first square with Camera or open
   [allmystuff.works/app](https://allmystuff.works/app/). Tap **Add to Home Screen**.
   Open the new icon and name your phone. A browser tab can have a separate
   identity and miss alerts when closed.
3. **On your PC**, click **I opened the app**. If asked, name this computer
   and click **Show PC code**.
4. **In AllMyStuff on your phone**, tap **Scan PC code**. Allow camera access
   and point the phone at the new square. Only scan your own PC.
5. **On your PC**, type the six digits from the phone and click **Add this phone**.
   This gives the phone access to your devices. Keep both apps open.
6. **On your phone**, tap **Turn on notifications**, then **Allow** if asked.
   Look for the name of an online PC. [Keep it running](docs/USING-ALLMYSTUFF.md#chat-alerts-for-a-closed-browser)
   for Chat alerts and call invitations while the phone app is closed.

No camera? Choose **Use an ID instead** on both devices and enter the full
private ID on your PC. If the phone option is missing, enter the ID under
**Settings → Fleet → Claim a remote device**, choose **Claim device**, and
approve once if asked. Never share the codes with anyone.

## Your first fleet

1. Open AllMyStuff on two computers on the same network.
2. On the first, choose **Start a fleet → Link another computer**.
3. On the second, choose **Join my fleet**. Name it and click **Make claimable**.
4. On the first, check the name of each computer, then choose **Review → Claim**.
5. Open **Remote control**, select the computer and a display, then choose **Connect**.

Using one computer? On the **Link another computer** screen, choose
**Start with just this computer**. Enter your computer’s name and your own
name, then click **Start my fleet**. Add devices later from **Overview**.

Skipped setup? Use **Settings → Fleet** to start a fleet and **Devices →
Make claimable** on the second computer’s own card to offer it. For machines
on different networks, see [Claim a remote computer](docs/USING-ALLMYSTUFF.md#claim-a-remote-computer).

Once claimed, the devices can connect from different networks. To keep a
computer reachable after quitting the desktop app, set up
[Always On](docs/USING-ALLMYSTUFF.md#always-on).

See [Using AllMyStuff](docs/USING-ALLMYSTUFF.md) for walkthroughs or the
[documentation map](docs/README.md) for engineering and contributor guides.

## What it does

| Feature | What you can do |
| --- | --- |
| [Remote control](docs/USING-ALLMYSTUFF.md#remote-control) | Control shared displays, pop out monitors, and manage [hardware KVM](docs/USING-ALLMYSTUFF.md#kvms) video, power, and install media. |
| [Networking](docs/USING-ALLMYSTUFF.md#meshes) | Manage venues, meshes, and your fleet. |
| [Always On](docs/USING-ALLMYSTUFF.md#always-on) | Run the node in the background so authorized devices can connect after the app quits. |
| [Support](docs/USING-ALLMYSTUFF.md#support) | Give or receive remote help using a Connect Number and the recipient's approval. |
| [Sites](docs/USING-ALLMYSTUFF.md#sites) | Reach an authorized web service or other TCP service through a saved local address. |
| [Mapped drives](docs/USING-ALLMYSTUFF.md#map-a-drive-or-folder) | Use an authorized folder as a Windows drive letter or a macOS or Linux mount. |
| [Files](docs/USING-ALLMYSTUFF.md#files-and-drives) | Browse Fleetfiles across your devices, fetch files on demand, and restore earlier versions. |
| [Terminal](#amsterm) | Open a shell on another device or attach to an existing terminal session. |
| [Sharing](docs/USING-ALLMYSTUFF.md#share-with-another-person) | Choose which resources each of your devices shares with another fleet. |
| [Chat](docs/USING-ALLMYSTUFF.md#chat) | Send messages and [Fleetfiles attachments](docs/USING-ALLMYSTUFF.md#chat-attachments) to a fleet or group. Start a [call](docs/USING-ALLMYSTUFF.md#start-or-join-a-call) for screens, cameras, audio, and files. |
| [Agents](#use-allmystuff-from-codex) | Give an agent the AllMyStuff skill and ask it to set up or use your devices. |
| [Performance](docs/USING-ALLMYSTUFF.md#performance) | Compare system load with app usage, check available temperature sensors, and capture traffic by mesh. |

The detailed native-drive and KVM media behavior is documented in
[Native drive mapping over the mesh](docs/DRIVE-MAPPING.md).

<a id="fleets-meshes-shares-and-rooms"></a>

## Fleets, meshes, shares, and calls

| Concept | What it means |
|---|---|
| **Venue** | Virtual places for devices to gather and signal to each other. |
| **Mesh** | Signal names that devices gather under at venues. |
| **Fleet** | Private mesh for your personal devices to find each other across venues. Membership carries an owner, manager, or member role. Owners can also [delegate management and on-demand device access to another fleet](docs/external-managers.md). |
| **Share** | Access to selected resources from one device, granted to another fleet. Each direction is managed separately. |
| **Call** | A temporary session started in a fleet or group conversation. Participants choose what to share. |

Fleet membership, sharing, call permissions, and support consent determine
what you can do with the devices you discover.

## AMSTerm

`amst` comes with AllMyStuff and opens a mesh terminal from the command line:

```sh
amst                         # a shell on this machine
amst --list                  # find a device by name
amst Studio-PC               # a new shell on another fleet machine
amst Studio-PC --sessions    # list its open terminal sessions
amst Studio-PC --attach term-3
```

On Windows, the installer also adds an AMSTerm launcher, shortcuts, and an
**AMSTerm here** folder menu. If this machine's node is not running, `amst`
starts the desktop app or the installed headless node as appropriate.

<a id="use-allmystuff-from-codex"></a>
### Use AllMyStuff from your agent

**Ask your agent to work on the computer that has the files, runs the
service or needs help.** It can read logs in a remote terminal, map a
project folder as a local drive, send a file in [chat with hybrid post-quantum
encryption](docs/CHAT.md), or help someone through an approved remote desktop session.

Start with the skill, even before installing AllMyStuff. You don't need
to set up Tailscale, configure a VPN or create an AllMyStuff account.
Computers on the same LAN can connect directly. For internet access,
use the shared connection servers or [run your own](#how-it-works).

```sh
npx skills add https://allmystuff.works -g
```

You can also give your agent [allmystuff.works/SKILL.md](https://allmystuff.works/SKILL.md),
use **Settings → Agents** in the desktop app, or install the
[Codex or Claude Code plugin](docs/USING-ALLMYSTUFF.md#install-from-an-agent).

> My home dashboard won't open on this laptop. Use $allmystuff to check
> the server logs and test the connection from here. Ask before changing anything.

The skill uses your existing permissions. See the
[Agents guide](docs/USING-ALLMYSTUFF.md#agents) for setup, updates and examples.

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

Two installed computers on the same LAN can find one another over mDNS
and connect directly without a server. Across networks, signaling helps
devices meet and STUN helps them find a direct path. If that fails, TURN
can relay encrypted traffic. Use the shared venue or
[run your own signaling, STUN and TURN services](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SERVICES.md).
Add your endpoints in **Networking → Add venue** and use that venue on
both devices. For a private deployment, also check other active meshes
and any public fallback settings.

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

### Hybrid post-quantum key exchange

Compatible [desktop](.myownmesh-rev) and [browser](gui/BROWSER.md)
peers combine **X25519** and **ML-KEM-768** in TLS 1.3 on the ordered
WebRTC data channel. Both contribute to the keys, helping protect recorded
data from future decryption. With the [MyOwnMesh CLI](https://github.com/mrjeeves/MyOwnMesh#hybrid-post-quantum-key-exchange)
connected to the relevant daemon, run `myownmesh ctl peers <network>`
and look for `hybrid_tls` under `data_protection` on each link.

An older peer may show `classical_dtls`. Device identity signatures and
native audio and video streams still use classical cryptography.
[Chat](docs/CHAT.md) adds separate message encryption and signatures.

## Project status

AllMyStuff is under active development and ships frequent releases. The
desktop app and headless node are built and tested on macOS, Linux, and Windows.
The [web app](https://allmystuff.works/app/) works on iPhone and Android today.
The [native mobile client](docs/MOBILE.md) is still in development.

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
