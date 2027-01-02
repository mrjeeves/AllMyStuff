<div align="center">

# AllMyStuff

**Reach your computers from a browser. Take your apps anywhere.**

Connect your devices, build an app with your agent, or invite a friend to play.<br>
No AllMyStuff account or separate VPN required.

**[Open the web app](https://allmystuff.works/app/)** · **[Download for desktop](https://allmystuff.works/download/)** · [App Library](#app-library) · [Agent skill](#use-allmystuff-from-your-agent) · [All guides](docs/README.md)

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

The [web app](https://allmystuff.works/app/) can start or join a **fleet**,
the group of devices you manage together. To reach a computer’s desktop,
files or terminal, [install AllMyStuff](#install) on that computer.

| I want to… | Start here |
| --- | --- |
| Reach my computer from my phone | [Scan the computer’s QR code](#connect-your-browser) or enter its nine-digit Connect Number. |
| Connect my own computers | [Start a fleet](#your-first-fleet) and invite the second computer to join. |
| Make an app | [Give your agent an idea](#use-allmystuff-from-your-agent) or open **App Library → Create app**. |
| Get a friend’s app | [Connect your fleets](#connect-with-a-friend), then browse their [App Library](#app-library). |
| Help someone once | Enter their Connect Number in [Support](docs/SHARING.md#support). They review the request before the session starts. |

Enable [Always On](docs/REMOTE-ACCESS.md#always-on) on a computer that
should stay reachable after you quit the desktop app. The computer still
needs power, a network connection, and any required OS permissions.

## App Library

A Home icon can open a [card game](gui/examples/ecosystem/README.md#high-tide)
that runs entirely inside AllMyStuff. It can also launch a program you already
use. A [DaVinci Resolve client](gui/examples/ecosystem/README.md#davinci-client),
for example, can connect to a project server and mount the media drive
before opening the editor.

Open [App Library](https://allmystuff.works/app/#library) on Home to browse
apps from connected fleets. Search by name, fleet or tag. Keep AllMyStuff
open and unlocked on both devices during a download.

<p align="center">
  <a href="docs/design/fleet-library.png"><img src="docs/design/fleet-library.png" width="29%" alt="Two fleet libraries with counts of public and requestable apps."></a>
  <a href="docs/design/fleet-updates.png"><img src="docs/design/fleet-updates.png" width="29%" alt="App updates from Cloud Harbor. Crew Planner needs approval and Daybreak can update immediately."></a>
  <a href="docs/design/make-my-own.png"><img src="docs/design/make-my-own.png" width="29%" alt="Make my own creates Night Flight from Daybreak with separate saves and credit to the original creator."></a>
</p>

### Share an app

When you create or edit an original, add tags like **Games** or **Cards**
to organize it and choose who can get a copy.

| Visibility | What a friend can do |
| --- | --- |
| **Private** | Open a card you send directly in Chat. The app stays out of their browse results. |
| **Requestable** (default) | Choose **Request**. You can approve or decline in the bell or App Library. Approval sends one copy of that version. |
| **Public** | Choose **Get** while connected to your fleet. They can share the app again. |

Friends review the download before installing. A library copy leaves out
your saves and local connections. It grants no access to your devices.

For a live service, right-click or touch and hold its Home icon and choose
[Share app](docs/APPS.md#share-in-chat). **Use mine** points your friend
to your service. **Run their own** gives them the setup to connect to
theirs. Review any service or folder grant separately in **Sharing**.

### Update it or make it your own

- **Publish an update.** Edit your original on the sending device, keep its
  ID and type, and raise the version. Friends can get listed updates without
  another Chat card. For a private app, send a new card.
- **Get an update.** Choose **Update** or **Request update** in
  **App Library → Updates**. Review changes from the original sender.
  Updates keep the icon, saves and compatible connections but can replace
  local edits.
- **Make my own.** Choose **••• → Make my own** on an installed public
  copy or one of your originals. The new app credits its source and starts
  with its own ID, saves and updates. You can keep both versions.

[Browse the illustrated guide](https://allmystuff.works/features/apps/#fleet-libraries) · [App formats and examples](docs/APPS.md)

<a id="use-allmystuff-from-codex"></a>

## Use AllMyStuff from your agent

Open **Home → Agents → Install skill** on the computer where your agent runs.
With Node.js, you can also install the [skill and its guides](skills/allmystuff/SKILL.md)
from a terminal.

```sh
npx skills add https://allmystuff.works -g
```

With the desktop app open and unlocked, try this request.

> Use the AllMyStuff skill to make a private card game from the High Tide
> template. Add a best-of-three mode. Show me the icon and installation plan
> first. Once I approve, install it and test a solo hand. Keep the source
> so we can change the rules later.

Your agent uses the same command-line tools and access you have on this
computer. To browse apps, check updates or review alerts yourself, run

```sh
allmystuff apps catalog --json
allmystuff apps catalog --action updates --json
allmystuff apps catalog --action alerts --json
allmystuff apps catalog --action status --json
```

Use `status` to see live requests and downloads even with alerts turned off.

[Codex and Claude Code setup](docs/USING-ALLMYSTUFF.md#install-from-an-agent) · [Create an app](skills/allmystuff/references/creating-apps.md) · [Manage apps and alerts](skills/allmystuff/references/sharing-and-maintaining-apps.md)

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

1. On your computer, choose **Start a fleet** during setup or **Home → Add device** in an existing fleet. Leave the private QR code on screen.
2. On your phone, open the [web app](https://allmystuff.works/app/). If you want a Home Screen icon, add it and open it **before pairing**. A browser tab can have a separate identity.
3. On the phone, choose **Scan PC QR code**. On the computer, check that the phone’s name and Connect Number match, then choose **Approve phone**.

**No camera?** Enter the computer’s Connect Number on the phone and choose
**Ask to join**. Review the request on the computer and accept the invitation
on the phone. [See both pairing options](docs/USING-ALLMYSTUFF.md#connect-a-phone).

Return using the same [browser profile or Home Screen icon](docs/USING-ALLMYSTUFF.md#use-a-browser-as-a-device).
Clearing site data can erase this device’s identity and local files.

## Your first fleet

On an unclaimed device, open **Devices → This device**. Choose **Start fleet**
to own a new fleet or **Make claimable** to join an existing one.

To invite another computer by number, choose **Home → Add device → Other
device** on the first computer. Enter the other computer’s Connect Number.
On that computer, verify the request and choose **Join fleet**. Fleet owners
and managers can control the computer and access its files.

[Add another computer](docs/USING-ALLMYSTUFF.md#add-a-computer-to-your-fleet) ·
[Claim across networks](docs/USING-ALLMYSTUFF.md#claim-a-remote-computer) ·
[Find a device](docs/USING-ALLMYSTUFF.md#devices-and-fleet-grouping)

## Connect with a friend

In **Sharing → Connect a fleet**, scan your friend’s QR code or enter their
Connect Number. Compare the codes together before approving. Each of you
keeps your own fleet. With both sides up to date, the two approving devices
appear first. Another device introduces itself when it reaches out.

- **Play together.** Choose **Play a game** from the Chat share menu. In
  [games that support drop-in play](docs/GAMES.md#drop-in-play), a friend
  can join mid-game. If a supported game has closed and your friend is
  still playing, [rejoin the room](docs/GAMES.md#returning-after-closing-a-game)
  from your synced save. For [turn-based games](gui/examples/ecosystem/README.md#last-light),
  the same Chat card shows whose turn it is.
- **Share a resource.** Choose a [folder, service, terminal or screen](docs/SHARING.md#share-with-another-person)
  in **Sharing**. Connecting fleets alone grants no resource access.
- **Disconnect.** On the device that made the connection, open
  **Networking → Fleet bridges** and find the **Direct** link.

## What it does

| Task | Example |
| --- | --- |
| [Remote control](docs/REMOTE-ACCESS.md#remote-control) | Put two remote monitors on separate local displays. Use an attached [hardware KVM](docs/REMOTE-ACCESS.md#kvms) to reach firmware or power on a computer. |
| [Files & drives](docs/FILES.md#files-and-drives) | Fetch a Fleetfiles project on demand, recover a previous version, or [mount a shared folder](docs/FILES.md#map-a-drive-or-folder) as a native drive. |
| [Services and Sites](docs/REMOTE-ACCESS.md#sites) | Use a private dashboard or database through a local address without opening a public port. |
| [Terminal](#amsterm) | Run a command on a server or rejoin an existing shell from another device. |
| [Chat and calls](docs/MESSAGES.md#chat) | Send files to a fleet or group, browse [shared media](docs/MESSAGES.md#chat-attachments), or [start a call](docs/MESSAGES.md#start-or-join-a-call) to share a screen. |
| [Support and Toolbox](docs/SHARING.md#use-toolbox) | Check a computer’s health, run a repair, or open an authorized remote diagnostic tool in its own window. |
| [Performance](docs/REMOTE-ACCESS.md#performance) | Compare system load with app usage and inspect traffic by mesh. |
| [Agents](#use-allmystuff-from-your-agent) | Ask your agent to check whether a dashboard is running on Studio-PC and reachable from your laptop. |
| [Wallpaper feeds](docs/WALLPAPERS.md) | Rotate scenes, schedule a movie for a special day or send a wallpaper feed in Chat. |

<a id="fleets-meshes-shares-and-rooms"></a>

<a id="fleets-meshes-shares-and-calls"></a>

A [mesh](docs/USING-ALLMYSTUFF.md#meshes) helps devices find each other.
Seeing a device under **Local** gives you no control over it. Review or revoke
access in **Sharing**. For ongoing administration, fleet owners can
[delegate management to another fleet](docs/external-managers.md).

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
here** to the folder menu. See the [terminal guide](docs/REMOTE-ACCESS.md#terminal).

## Headless machines

[Install the command-line tools and node](docs/REMOTE-ACCESS.md#headless-machines)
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

See [device credentials and recovery](docs/profile-storage.md) for browser
key storage, optional OS protection and unattended startup.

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
