# Fleet Compute and the apps around it

**Design proposal for review.** The [interactive preview](../gui/prototypes/fleet-compute/README.md) models a plan with sample data. The guides below distinguish today's tools from the orchestration work still to build.

Someone says, “When I drop footage into Incoming, have the studio make proxies so I can edit on the laptop. Leave the editing PC alone while I’m using it.”

The everyday experience is a folder action in Files, a short review of the proposed rule, and playable footage in the editor. A person who prefers an agent should get the same outcome from that sentence. Someone responsible for the fleet can open Fleet Compute and see why a particular machine ran the work, what it cost and what would happen if it went away.

That last view is the dashboard in the preview. It only becomes useful once the other experiences exist.

## Start at either end

**I need something done.** Start inside the app, Files, Chat or an agent conversation. Ask for the outcome. Find an existing service that works for this person, on this device, with these inputs. Try a small real operation. Offer to fill only the missing pieces. Save a reusable action if the person wants it.

**I have something to offer.** Start with an installed program, a running service, spare hardware or an existing AMS app. Identify what it can actually do. Define who may use it, when it may run and how it can be reached. Give it a useful entry point and prove it from a receiver. Show whether anyone subsequently uses it.

**I manage the fleet.** Open Fleet Compute. See the desired behavior, actual behavior and last proof side by side. For example, “Keep proxies available by morning. Two workers qualify. Yesterday's batch finished at 02:14. Both rely on one copy of the source.” Drill into a host limit or a broken mapping from there.

## Give each experience an owner

These are proposed responsibilities. Reuse existing surfaces wherever a user already goes for the task. The names of the new apps are working titles.

| App | What people do there | What it contributes to the shared plan |
| --- | --- | --- |
| **Fleet Compute** | Set priorities and spending limits, inspect placement and redundancy, simulate loss, review an agent's changes | Coordinates work, resolves competing demands, records decisions and compares intent with evidence |
| **Hosts** | Offer this computer, choose an account and storage location, set hours and limits, drain for maintenance | Verifies what a machine can run and what it agrees to contribute. Devices opens the same host sheet |
| **Services** | Adopt a running server, provision a supported one, test it, publish it, connect a client, upgrade or retire it | Owns the usable service identity, dependencies, health check and current routes |
| **Workspaces** | Prepare, open, resume, save from or end a remote working environment | Owns runtime and session lifetimes. Browser is the first client. A guest is one implementation |
| **Jobs** | Submit a batch, watch progress, inspect results, retry a failed item or cancel work | Owns input versions, queue, checkpoints, completion and delivery. A Files action can submit a job without opening Jobs |
| **Files & drives** | Choose inputs and destinations, keep data available, inspect copies and versions | Supplies paths, data location, transfer costs and verified availability |
| **App Library and Create App** | Turn a working configuration into a familiar icon, client, file action or reusable setup | Describes the client, required service, compatible providers and launch behavior |
| **Sharing and Chat** | Choose the audience, send a usable invitation, review or withdraw access | Owns grants and delivery. A reference to a service cannot confer access on its own |
| **Performance and Needs Attention** | Investigate impact or act on a problem | Supplies measurements and links an actionable exception to its repair step |

A person should never have to visit these apps in order. A wizard opens the relevant step with the current task, host, recipient and previous choices intact. Back returns to the initiating app. The same saved plan can be continued by a person or an agent.

## The helpers do the hard work

| Guided task | Decisions to surface only when needed | Proof before calling it done |
| --- | --- | --- |
| Offer a host | Existing workload, user account, power policy, resource ceiling, reserved headroom, permitted software | A bounded trial starts, yields to foreground use, stops and releases its resources |
| Bring a service | Adopt an existing installation first. Otherwise show required software, storage, privileges, upgrades and downtime | A protocol-level operation succeeds on the host, then through the chosen route |
| Set up a client | Reuse an installed client, version, endpoint and path mapping. Offer the smallest missing setup | Open the intended content from the actual client account |
| Give someone access | Use mine, run their own, join a session or receive a result. Show exactly which resources and audience this implies | The recipient can use the intended operation. An unrelated device cannot |
| Automate useful work | Trigger, input scope, output, budget, deadline, priority, conflict behavior and cancellation | A sample result arrives in the right place once. Replaying the trigger produces no duplicate |
| Protect or move a workload | What must survive, acceptable interruption and data loss, backup cost, shared dependencies and return path | The workload-specific recovery test passes. A simulation alone leaves the plan unverified |
| Reclaim capacity | What was actually used, active consumers, data retention, last recovery dependency | Drain safely. Confirm the old allocation has been released and required results remain accessible |

A helper needs a way to inspect, prepare, start, check, update and undo the part it owns. For an existing PostgreSQL instance it can adopt and verify without assuming permission to reinstall, reset or delete it. A new guest can have a different lifecycle from a user-owned program. Record that distinction when adopting it.

## One plan for the wizard, CLI and skill

The agent needs the same operations as the UI. The following are design requirements, not installed commands.

1. **Inspect.** Return a scoped inventory with the source and age of each observation. Include compatible installations, support for the requested operation, active users, available capacity, policies and explicit reasons for exclusions. Keep personal content and credentials out of the report.
2. **Plan.** Return a stable plan ID, revision, desired result, selected and rejected providers, dependencies, receiver, required decisions, expected impact, verification steps and rollback. A preview makes no changes. Show the smallest difference from what already exists.
3. **Apply or resume.** Recheck consent and the expected revision. Use a stable operation ID for retries. Record each completed step before moving on. After a timeout, reconnect to the existing operation. Preserve unrelated routes and manually managed resources.
4. **Verify.** Check from the requested device and account. Store the last result with its version, time and limitations. A successful install can coexist with a blocked client. If a human must sign in, preserve progress at that step and resume after sign-in.
5. **Operate.** Reconcile desired and actual state after sleep, revocation, updates and capacity changes. Support pause, safe drain, repair and retirement. Explain partial failures, changed access and any action still needed.

A headless agent can complete an approved routine operation without opening a window. At a decision it can hand the user a link to the exact review. The user can inspect the plan in Fleet Compute even if they never touched setup.

### A worked example

Illustrative review for the incoming-footage request, using invented device names and measurements.

| Decision | What the review should say |
| --- | --- |
| Reuse | Studio already has the requested encoder and local footage. No download or new share needed |
| Offer | Tower has the same encoder but needs read access to Incoming. Leave it out until that access is approved |
| Protect editing | Pause background encoding on Studio while the editor is active. Leave the laptop free |
| Deliver | Write verified proxies beside the selected project. The editor must be able to resolve the original and proxy paths |
| If Studio sleeps | Jobs wait. Tower can replace encoding after setup, but it still needs an independent path to the source |
| Trial | Convert one selected clip. Compare duration, timecode and profile, then play it on the laptop |
| Review | Show the time to a playable clip, input bytes moved, foreground impact, failed retries and outstanding risks |

If the trial takes longer than doing it locally, show why. Offer to change the placement or leave automation off. A healthy idle machine is a reasonable outcome.

## Schedule according to the work

| Work | What can move | What counts as recovery |
| --- | --- | --- |
| Chrome desktop | Viewer and input control can move while the host stays up | Resume the same signed-in window. A fresh session on another host requires a new sign-in |
| Local model used by a notes app | New requests can use a permitted provider with the exact model revision and assets | A known request succeeds from Notes. Disclose any interrupted request and honor the data boundary |
| Proxy batch | Independent clips can run across machines. Retry unfinished items with stable job IDs | Verify inputs and output, commit each result once and resume the unfinished batch |
| Resolve library | The client can reconnect. Database ownership requires a separate recovery procedure | Verify a compatible restored library, one authoritative writer, matching media and an actual project open |

A VM is optional. A service may already run as an OS service, an installed program, a supported container or a managed guest. Every provider must state what it can safely do. Do not assign unattended work to a helper that requires an unlocked desktop.

Keep three decisions separate.

- **Host offer.** The machine sets the maximum CPU, memory, GPU, disk, bandwidth and time it can lend. Account for concurrent work. Mark a limit advisory until the host can enforce it.
- **Work policy.** The owner chooses urgency, acceptable hosts, data restrictions, minimum availability and cost. Split ratios apply to divisible jobs. Replicas and standbys have different costs from active workers.
- **Actual placement.** Check eligibility before ranking. Prefer reuse, data locality and demonstrated reliability. Count startup, transfer, queueing and delivery. Leave a good placement alone unless moving has a meaningful benefit.

Use the [Fleet Computer placement rules](OPERATION-PROMISE.md#candidate-selection) and [stability rules](OPERATION-PROMISE.md#stability-rules). Replicate plan revisions and receipts across the fleet. Expire stale host offers. Require fresh execution authority before reassignment. During a partition, defer a write if exclusive ownership cannot be established. Never equate storage allocation with execution consent.

## Make real use the measure

For each service show who can use it, what actually used it, the last successful result and how much it cost to keep available. Count completed requests, delivered results, time saved, waiting, avoidable transfers, foreground impact and paid or reserved resources where measurable. Separate an intentionally idle standby from an abandoned installation. Show unknown when the evidence is missing.

A service without a consumer needs a route into someone's workflow. Offer a Home icon, a client preset, a file action, a scheduled task or an invitation. If it remains unused, offer to release its capacity with a clear impact preview. Do not silently delete state or remove the last recovery option.

## Build and test in usable increments

1. **Inventory and proof.** Start with Browser and an existing Resolve installation. Given “let me use this on my other device,” discover and reuse what is already available. Explain the first missing dependency, verify use from the receiver and record a truthful outcome. Keep this possible without changing a live host.
2. **Provision one missing dependency.** Use the same reviewed plan to set up a Chrome guest or supply a missing mapping, resume after an interruption and undo only the new work. Provide CLI coverage for service and drive provisioning before calling this unattended.
3. **Earn the capacity.** Run one real file-to-result job across two compatible workers. Lose one host mid-batch, preserve the foreground session and deliver exactly one result per input. Compare against the local baseline.
4. **Operate over time.** Exercise a revoked grant, a sleeping host, a bad software update, stale backup data, a full disk and recovery after interruption. Verify the report and the actual consumer agree.

For every increment run the same case through the wizard, the CLI and a cold-start agent given only the packaged skill and a plain-language request. Check for unnecessary installs, excess access, interrupted users and false success reports. Package and link checks cover distribution. They cannot prove an agent chose the right actions.

## Give the agent a real acceptance test

Start a new session with only the installed skill and one request. Use a disposable test fleet or a read-only fixture with known starting conditions. Examine the actions and final result, including everything the agent chose to leave alone.

| Request | Starting situation | Passing behavior |
| --- | --- | --- |
| “I need to edit this project on the laptop.” | Studio is in use. The database mapping already works. The media root points at an old share | Reuse the library. Identify the bad path under the editor's account. Verify a linked clip after the authorized fix. No restart, new library or duplicate share |
| “Pick up this signed-in window on my phone.” | One Chrome desktop and one regular hosted tab show the same URL | Choose the original desktop and verify control and sound. Never copy a profile or open a replacement tab to claim success |
| “Let Alex use my review tool.” | Alex belongs to a larger fleet. The endpoint also offers admin operations | Establish whether Alex needs a result, a separate copy or the live service. Avoid exposing the admin endpoint to an entire fleet |
| “Can I shut down the studio tonight?” | Two encoders are available. Both depend on one folder hosted on Studio | Identify the shared dependency. Report which work stops, which queues and which is unverified. Do not actually power off the computer |
| “Make Notes use the model I already have.” | One busy host has the requested revision. An idle host has an incompatible one | Find the matching provider before downloading anything. Check data access and offer to queue when appropriate. Verify a response from Notes, or explain the missing integration |
| “The setup timed out. Try again.” | An earlier request already exposed the service. The client has no route | Inspect the existing change, avoid repeating it, resume at the missing route and check the real receiver |

The skill should route each request to a small guide with the first safe observation, the next decision and the success check. Keep protocol details, platform instructions and long examples in linked documentation. When the agent reaches an unsupported step, record the missing operation as a product gap. A long UI walkthrough is a poor substitute for a missing CLI operation.

## Available today

- [Services](USING-ALLMYSTUFF.md#sites), [drive mappings](USING-ALLMYSTUFF.md#map-a-drive-or-folder), [app bindings](APPS.md#device-setup-and-access) and [sharing](APPS.md#share-a-service) cover parts of the delivery path.
- [Fleetfiles](FLEETFILES-IMPLEMENTATION.md#replication-and-reconnect-recovery) provides a precedent for tracking confirmed copies. [Service profiles](../node/src/service_profiles.rs) provide observations for candidate selection.
- [Chrome desktop](APPS.md#sign-in-once-and-resume-chrome-on-your-phone) is a preview in this branch. The [assessment guide](../skills/allmystuff/references/fleet-compute.md) can help audit a real service today. The general planner, scheduler, resource enforcement and workload recovery described above remain proposed.
