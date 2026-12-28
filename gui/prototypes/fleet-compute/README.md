# Fleet Compute preview

Open [index.html](index.html) in a browser. Everything runs in the page with sample data. It makes no requests, starts no software, and resets on reload. The **Agent plan** shows decisions produced by the sample rules. **Download plan** saves them as JSON.

## Try the decisions

- Choose **Test an outage → Studio PC**. The model can serve new requests on Tower. Proxy jobs redistribute. Chrome needs a fresh sign-in and the project library stays offline. Select **Fleet Browser** to model starting a blank desktop on Tower. **End test** restores the normal scenario.
- Open **Agent plan → Preview change**. Losing Tower initially leaves a proxy job waiting. Compare the proposed extra core against each possible single outage before applying it.
- Open a host to change its CPU and memory offer. Open **Video proxies** to adjust relative shares. A zero share opts that computer out. Ten independent jobs are assigned by weight within the capacity left by interactive work.
- Choose **Add host → Edit PC**. Its installed model has an incompatible revision. Try selecting it as a standby under **MyOwnLLM**.

## How this fits AMS

See [Fleet Compute and the apps around it](../../../docs/FLEET-COMPUTE.md) for the proposed user journeys, helpers, agent workflows and recovery tests beyond this dashboard.

A proposed built-in app would expose the [distributed processing plan](../../../docs/OPERATION-PROMISE.md#distributed-processing). Browser and other apps would remain the usual entry points for using those resources.

| Existing part | What Fleet Compute could use |
| --- | --- |
| [Chrome desktop](../../../docs/APPS.md#sign-in-once-and-resume-chrome-on-your-phone) | A session that lives on one computer while other fleet devices can take over viewing it. |
| [Fleetfiles storage plan](../../../node/src/storage_plan.rs) | The pattern for replicating per-host allocations. Execution needs its own opt-in. |
| [Service profiles](../../../node/src/service_profiles.rs) | Observations of availability and reliability when choosing hosts. |
| [App model](../../../docs/APP-MODEL.md) | Requirements for compatible programs, services and data access. |

This prototype simulates compatibility, placement and outages. It does not measure hardware, enforce limits, provision a guest, move credentials, or verify backups. A live implementation needs host consent, actual capacity checks and enforcement, app-specific health checks, and verified recovery procedures. The ability to store a file grants no permission to execute a workload.

## Local checks

Run from the repository root with Node and the GUI dependencies installed. The UI checks launch headless Chrome in an isolated profile. An optional directory argument to the second command saves screenshots.

```sh
node --test gui/prototypes/fleet-compute/test.mjs
node gui/prototypes/fleet-compute/ui-test.cjs
```
