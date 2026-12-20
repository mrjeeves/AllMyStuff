<div align="center">

# AllMyStuff

**Control a computer, open a terminal, or get a file from a browser.**

Connect your own devices or give someone else access to just what they need.<br>
No AllMyStuff account or separate VPN required.

**[Open the web app](https://allmystuff.works/app/)** · **[Download for desktop](https://allmystuff.works/download/)** · [User guide](docs/USING-ALLMYSTUFF.md) · [Agent skill](#use-allmystuff-from-codex)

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

## Get started

Install AllMyStuff on the computer you want to reach. On the device in your
hand, open the web app or use another installed copy. Choose the connection
that fits the job.

| I want to… | Start here |
| --- | --- |
| Reach my computer from my phone | [Pair a phone or tablet](#connect-your-browser) with the web app. |
| Connect my own computers | [Start a fleet](#your-first-fleet) and claim the other computer. |
| Work with someone else | [Share a folder, desktop, terminal, or service](docs/USING-ALLMYSTUFF.md#share-with-another-person). Each side decides what to grant. |
| Help someone once | Ask for their nine-digit [Connect Number](docs/USING-ALLMYSTUFF.md#support). They review the request before the session starts. |

Enable [Always On](docs/USING-ALLMYSTUFF.md#always-on) on a computer that
should stay reachable after you quit the desktop app. The computer still
needs power, a network connection, and any required OS permissions.

## Install

[Download an installer or portable build](https://allmystuff.works/download/)
for Windows, macOS, or Linux. For macOS and Linux we recommend the terminal installer.

**macOS and Linux**

```sh
curl -fsSL https://allmystuff.works/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://allmystuff.works/install.ps1 | iex
```

The scripts install the app, command-line tools, and MyOwnMesh runtime.
If the install directory is missing from `PATH`, they may update your shell
startup file or Windows user `PATH`. Review the [Unix](scripts/install.sh) or
[Windows](scripts/install.ps1) script, or get individual packages from
[GitHub Releases](https://github.com/mrjeeves/AllMyStuff/releases).

## Connect your browser

1. On your computer, choose **Start a fleet** during setup or **Overview → Add device → Phone or tablet** in an existing fleet.
2. On your phone, open [allmystuff.works/app](https://allmystuff.works/app/). If you want a Home Screen icon, add it and open it **before pairing**. A browser tab can have a separate identity.
3. Follow the [pairing steps](docs/USING-ALLMYSTUFF.md#connect-a-phone). Scan the private PC code inside AllMyStuff, then enter the six digits from the phone on your computer.

A [desktop browser](docs/USING-ALLMYSTUFF.md#use-a-browser-as-a-device)
can also join a fleet. Use a shared mesh or a private claim ID. The browser
stores its identity locally, so clearing site data can remove access.

## Your first fleet

On one computer, choose **Start a fleet → Link another computer**. On the
second, choose **Join my fleet**, name the device, and select **Make claimable**.
On the first computer, check the name and choose **Review → Claim**.
Find the computer on the [device graph](docs/design/allmystuff-app.svg)
and choose **Remote control** to try it.

[Add another computer](docs/USING-ALLMYSTUFF.md#add-a-computer-to-your-fleet) ·
[Claim across networks](docs/USING-ALLMYSTUFF.md#claim-a-remote-computer) ·
[Find a device](docs/USING-ALLMYSTUFF.md#devices-and-fleet-grouping)

## What it does

| Task | Example |
| --- | --- |
| [Remote control](docs/USING-ALLMYSTUFF.md#remote-control) | Put two remote monitors on separate local displays. Use an attached [hardware KVM](docs/USING-ALLMYSTUFF.md#kvms) to reach firmware or power on a computer. |
| [Files & drives](docs/USING-ALLMYSTUFF.md#files-and-drives) | Fetch a Fleetfiles project on demand, recover a previous version, or [mount a shared folder](docs/USING-ALLMYSTUFF.md#map-a-drive-or-folder) as a native drive. |
| [Services and Sites](docs/USING-ALLMYSTUFF.md#sites) | Use a private dashboard or database through a local address without opening a public port. |
| [Terminal](#amsterm) | Run a command on a server or rejoin an existing shell from another device. |
| [Chat and calls](docs/USING-ALLMYSTUFF.md#chat) | Send files to a fleet or group, browse [shared media](docs/USING-ALLMYSTUFF.md#chat-attachments), or [start a call](docs/USING-ALLMYSTUFF.md#start-or-join-a-call) to share a screen. |
| [Support and Toolbox](docs/USING-ALLMYSTUFF.md#use-toolbox) | Check a computer’s health, run a repair, or open an authorized remote diagnostic tool in its own window. |
| [Performance](docs/USING-ALLMYSTUFF.md#performance) | Compare system load with app usage and inspect traffic by mesh. |
| [Agents](#use-allmystuff-from-codex) | Give your agent the skill to work across authorized computers. |

<a id="fleets-meshes-shares-and-rooms"></a>

## Fleets, meshes, shares, and calls

A [mesh](docs/USING-ALLMYSTUFF.md#meshes) helps devices find each other
at a venue. Discovering a device gives you no control over it.

- A **fleet** groups your own devices. Owners and managers can add devices. Owners can also [delegate management to another fleet](docs/external-managers.md).
- A **share** grants another fleet access to selected resources. Revoke it in **Sharing**.
- A **call** lets participants share screens, cameras, and audio for a session.

## AMSTerm

Use `amst` from an installed computer. Replace `Studio-PC` with a device
from the list and `term-3` with an existing session ID.

```sh
amst --list
amst Studio-PC --run "hostname"
amst Studio-PC --sessions
amst Studio-PC --attach term-3
```

Run `amst Studio-PC` for a new interactive shell. With no target, `amst`
opens a shell on this computer. On Windows, the installer adds **AMSTerm
here** to the folder menu. See the [terminal guide](docs/USING-ALLMYSTUFF.md#terminal).

<a id="use-allmystuff-from-codex"></a>

### Use AllMyStuff from your agent

Install the [AllMyStuff skill](https://allmystuff.works/SKILL.md) before or
after the app. The agent uses the access available on the device where it runs.

```sh
npx skills add https://allmystuff.works -g
```

> My home dashboard won’t load. Check whether the service is running on
> Studio-PC and whether this laptop can reach it. Ask before changing anything.

[Setup and examples](docs/USING-ALLMYSTUFF.md#agents) · [Codex and Claude Code plugins](docs/USING-ALLMYSTUFF.md#install-from-an-agent)

## Headless machines

[Install the command-line tools and node](docs/USING-ALLMYSTUFF.md#headless-machines)
on a server. Run `allmystuff serve` in the foreground or install the
background service with `allmystuff service install`. Check it with
`allmystuff service status`.

## How it works

Installed computers on the same LAN can discover each other over mDNS and
connect directly without a server. Across networks, signaling introduces
devices and STUN helps them find a direct route. If needed, TURN relays
encrypted traffic. Use the shared venue or [run your own connection services](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SERVICES.md).
For a private deployment, check the venues, active meshes, and fallback
settings on each device.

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

The desktop app and headless node target Windows, macOS, and Linux.
Use the [web app](https://allmystuff.works/app/) on iPhone and Android.
The [native mobile client](docs/MOBILE.md) is in development.

[Documentation](docs/README.md) · [Troubleshooting](docs/USING-ALLMYSTUFF.md#when-something-looks-stale) · [Report an issue](https://github.com/mrjeeves/AllMyStuff/issues)

## Build from source

Install [just](https://just.systems) and check the [prerequisites](CONTRIBUTING.md#quick-start).

```sh
just setup
just dev
```

See [Contributing](CONTRIBUTING.md) for checks and packaging,
[Architecture](ARCHITECTURE.md) for the Rust, [Tauri](https://tauri.app), and
[Svelte](https://svelte.dev) components, and
[Building the web app](gui/BROWSER.md) for the WebAssembly build.

## License

[MIT](LICENSE). See the [SMB notices](docs/THIRD-PARTY-SMB-NOTICES.txt)
and [PawnIO notice](node/vendor/pawnio/NOTICE.txt) for third-party components.
