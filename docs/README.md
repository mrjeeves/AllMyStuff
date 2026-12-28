# AllMyStuff documentation

[Open the web app](https://allmystuff.works/app/) · [Download for desktop](https://allmystuff.works/download/) · [First setup](USING-ALLMYSTUFF.md#first-time-setup) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

## Use AllMyStuff

Start with the computer you want to reach. [Start a fleet](USING-ALLMYSTUFF.md#first-time-setup)
for your own devices, [connect a phone](USING-ALLMYSTUFF.md#connect-a-phone) or
[invite a friend](SHARING.md#connect-two-fleets) who keeps their own fleet.

Choose a task for detailed instructions. Each illustrated guide includes
a request you can give your agent. These instructions follow `main`.
[Release notes](https://allmystuff.works/changelog/) cover the published builds.

<!-- website-guides:start -->

| Task | Illustrated guide |
| --- | --- |
| [Add a computer to your fleet](USING-ALLMYSTUFF.md#add-a-computer-to-your-fleet) | [Devices](https://allmystuff.works/features/devices/) |
| [Choose which meshes a device joins](USING-ALLMYSTUFF.md#meshes) | [Networking](https://allmystuff.works/features/private-networking/) |
| [Keep a computer reachable after you quit](REMOTE-ACCESS.md#always-on) | [Always On](https://allmystuff.works/features/always-on/) |
| [Control a screen or view a monitor](REMOTE-ACCESS.md#remote-control) | [Remote control](https://allmystuff.works/features/remote-control/) |
| [Run a command on another computer](REMOTE-ACCESS.md#terminal) | [Terminal](https://allmystuff.works/features/terminal/) |
| [Open a private site or database](REMOTE-ACCESS.md#sites) | [Services](https://allmystuff.works/features/sites/) |
| [Check load and network activity](REMOTE-ACCESS.md#performance) | [Performance](https://allmystuff.works/features/performance/) |
| [Find, keep or recover a file](FILES.md#files-and-drives) | [Files & drives](https://allmystuff.works/features/files/) |
| [Mount a remote drive or shared folder](FILES.md#map-a-drive-or-folder) | [Mapped drives](https://allmystuff.works/features/mapped-drives/) |
| [Review who can access what](SHARING.md#review-your-shares) | [Sharing](https://allmystuff.works/features/sharing/) |
| [Give or get temporary help](SHARING.md#support) | [Support](https://allmystuff.works/features/support/) |
| [Send a message, file or call invitation](MESSAGES.md#chat) | [Chat](https://allmystuff.works/features/chat/) |
| [Browse, create and share apps](APPS.md) | [Apps](https://allmystuff.works/features/apps/) |
| [Set up the AllMyStuff skill](USING-ALLMYSTUFF.md#agents) | [Agents](https://allmystuff.works/features/agents/) |
| [Arrange Home, widgets and Quick launch](HOME.md#the-main-view) | [Settings](https://allmystuff.works/features/settings/) |
| [Set a fleet PIN and save a recovery file](HOME.md#security) | [Security](https://allmystuff.works/features/security/) |

<!-- website-guides:end -->

### Common follow-ups

- **Devices** · [Find a device](USING-ALLMYSTUFF.md#devices-and-fleet-grouping) · [Remote claiming](USING-ALLMYSTUFF.md#claim-a-remote-computer) · [Headless setup](REMOTE-ACCESS.md#headless-machines) · [Hardware KVMs](REMOTE-ACCESS.md#kvms) · [Linux desktops](linux-remote-desktop.md)
- **Access** · [Fleet roles](USING-ALLMYSTUFF.md#fleet-settings-by-role) · [External managers](external-managers.md) · [Toolbox](SHARING.md#use-toolbox)
- **Phones** · [Browser identity](USING-ALLMYSTUFF.md#use-a-browser-as-a-device) · [Browser files](FILES.md#files-in-the-web-app) · [Notifications](MESSAGES.md#notifications) · [Closed-app alerts](MESSAGES.md#chat-alerts-for-a-closed-browser)
- **Apps** · [Library updates](APPS.md#update-a-copy-from-a-fleet-library) · [Make my own](APPS.md#make-my-own) · [Play together](GAMES.md#play-together) · [Move a layout across devices](HOME.md#saved-layouts)

## Build an app

Start with [Create your own app](APPS.md#create-your-own-app). The [app model](APP-MODEL.md)
explains how an icon connects to a website, program or service.
Check [phone compatibility](PHONE-APPS.md) before choosing a client.

- [DaVinci and High Tide examples](../gui/examples/ecosystem/README.md) · [Studio clock](APPS.md#try-a-real-service) · [App definitions and CLI](APP-REFERENCE.md)
- [App storage](APP-REFERENCE.md#private-app-files-and-databases) · [Live game Chat and voice](GAMES.md#chat-and-voice-in-live-games) · [Drop-in play](GAMES.md#drop-in-play)
- [Agent skill](../skills/allmystuff/SKILL.md) · [Create with an agent](../skills/allmystuff/references/creating-apps.md) · [Maintain and share apps](../skills/allmystuff/references/sharing-and-maintaining-apps.md)

## Work on AllMyStuff

Start with [Contributing](../CONTRIBUTING.md) to build and test a change.
[Architecture](../ARCHITECTURE.md) explains how the clients, node, and mesh fit together.

| Area | Implementation and verification |
| --- | --- |
| Clients | [Shared interface](../gui/README.md) · [Browser and WebAssembly](../gui/BROWSER.md) · [Native mobile](MOBILE.md) · [App icons](../gui/src-tauri/icons/README.md) |
| Connections | [Chat security and compatibility](CHAT.md) · [KVM protocol fixtures](../contract-fixtures/README.md) · [Video diagnostics](video-stall-diagnostics.md) |
| Storage | [Fleetfiles implementation](FLEETFILES-IMPLEMENTATION.md) · [Native drive mapping](DRIVE-MAPPING.md) · [SMB verification](SMB-MAPPED-DRIVES-TESTING.md) |
| Releases | [Release workflow](../CONTRIBUTING.md#release) · [Signing](../RELEASE-SIGNING.md) · [Browser publishing](../gui/BROWSER.md#what-gets-published) |

### Design and plans

These documents describe goals and acceptance criteria. Check the implementation
guide for current behavior.

- [Fleetfiles requirements](OPERATION-PROMISE.md) and [filesystem design](fleet-filesystem-design.md)
- [Video performance roadmap](../PERFORMANCE-ROADMAP.md)

## Historical engineering records

<details>
<summary>Past investigations, design alternatives, and test reports</summary>

These records refer to the versions and branches under investigation at the time.
Use the guides above for current setup and testing.

- **Files** · [Canvas prototype](FILES-CANVAS.md) · [Earlier scaling design](files-scale-design.md) · [Implementation milestones](FLEETFILES-COMPLETION-PLAN.md) · [Reliability review](FLEETFILES-RELIABILITY-REVIEW.md)
- **Video** · [Encoder integration report](INTEGRATION-REPORT-2026-07.md) · [Test kit](TESTER-KIT-2026-07.md) · [Pipeline evidence](video-pipeline-evidence.md) · [Reference handoffs](video-reference-handoffs.md)
- **Releases** · [0.6.5 test notes](RELEASE-0.6.5.md)

</details>
