# AllMyStuff documentation

[Open the web app](https://allmystuff.works/app/) · [Install AllMyStuff](../README.md#install) · [Read the user guide](USING-ALLMYSTUFF.md) · [Troubleshoot a connection](USING-ALLMYSTUFF.md#when-something-looks-stale)

## Use AllMyStuff

| Goal | Guides |
| --- | --- |
| Connect my devices | [First setup](USING-ALLMYSTUFF.md#first-time-setup) · [Phone or tablet](USING-ALLMYSTUFF.md#connect-a-phone) · [Browser](USING-ALLMYSTUFF.md#use-a-browser-as-a-device) · [Add a computer](USING-ALLMYSTUFF.md#add-a-computer-to-your-fleet) · [Across networks](USING-ALLMYSTUFF.md#claim-a-remote-computer) |
| Reach a computer | [Devices](USING-ALLMYSTUFF.md#devices-and-fleet-grouping) · [Remote control](USING-ALLMYSTUFF.md#remote-control) · [Linux sessions](linux-remote-desktop.md) · [Hardware KVMs](USING-ALLMYSTUFF.md#kvms) · [Always On](USING-ALLMYSTUFF.md#always-on) |
| Work with files | [Fleetfiles](USING-ALLMYSTUFF.md#files-and-drives) · [Browser files](USING-ALLMYSTUFF.md#files-in-the-web-app) · [History and storage](USING-ALLMYSTUFF.md#file-history-and-storage) · [Map a drive](USING-ALLMYSTUFF.md#map-a-drive-or-folder) |
| Use a server | [Terminal](USING-ALLMYSTUFF.md#terminal) · [Commands with amst](USING-ALLMYSTUFF.md#run-a-command-with-amst) · [Sites](USING-ALLMYSTUFF.md#sites) · [Headless install](USING-ALLMYSTUFF.md#headless-machines) · [Performance](USING-ALLMYSTUFF.md#performance) |
| Work with other people | [Sharing](USING-ALLMYSTUFF.md#share-with-another-person) · [Support](USING-ALLMYSTUFF.md#support) · [Toolbox](USING-ALLMYSTUFF.md#use-toolbox) · [External managers](external-managers.md) |
| Stay in touch | [Chat](USING-ALLMYSTUFF.md#chat) · [Attachments and gallery](USING-ALLMYSTUFF.md#chat-attachments) · [Calls](USING-ALLMYSTUFF.md#start-or-join-a-call) · [Notifications](USING-ALLMYSTUFF.md#notifications) · [Closed-app alerts](USING-ALLMYSTUFF.md#chat-alerts-for-a-closed-browser) |
| Use an agent | [Setup and examples](USING-ALLMYSTUFF.md#agents) · [Plugin installation](USING-ALLMYSTUFF.md#install-from-an-agent) · [Skill instructions](../skills/allmystuff/SKILL.md) |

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

- [Fleet Compute, hosting and using services](FLEET-COMPUTE.md) · [Fleetfiles requirements](OPERATION-PROMISE.md) and [filesystem design](fleet-filesystem-design.md)
- [Video performance roadmap](../PERFORMANCE-ROADMAP.md)

## Historical engineering records

<details>
<summary>Past investigations, design alternatives, and test reports</summary>

These records refer to the versions and branches under investigation at the time.
Use the guides above for current setup and testing.

- **Files** · [Canvas prototype](FILES-CANVAS.md) · [Earlier scaling design](files-scale-design.md) · [Implementation milestones](FLEETFILES-COMPLETION-PLAN.md) · [Reliability review](FLEETFILES-RELIABILITY-REVIEW.md)
- **Video** · [Encoder integration report](INTEGRATION-REPORT-2026-07.md) · [Test kit](TESTER-KIT-2026-07.md) · [Pipeline evidence](video-pipeline-evidence.md) · [Reference handoffs](video-reference-handoffs.md)

</details>
