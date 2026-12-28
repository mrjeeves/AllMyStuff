# What runs where and what survives an outage

Use this guide for an assessment. Fleet Compute is a design preview. The sample plan has no live hardware inventory or control. Never present a simulation as an applied change. If the user needs a working service now, start with [Services and clients](services-and-clients.md).

## Identify the dependency

Pick the user-visible task and the device that consumes the result. Trace it backwards through the client, authorized route, running program, exact data version and host. Include any service account, mapped path, model revision or guest needed to reproduce the result.

| Question | Evidence to collect |
| --- | --- |
| Which machines are candidates? | Match IDs in `allmystuff devices list`. Review Performance for headroom during normal use. Identify machines that may sleep, share a power source, or rely on the same storage |
| What already exists? | `apps list --json`, `apps inspect ID --json`, `apps resources --json` and the provider's version and health check. Check the [browser host list](browser-sessions.md) for a live desktop |
| Can a second host do it? | Check authorization, compatible runtime and assets, data freshness and independent access. An identical app icon or a second storage copy proves only that one piece exists |
| Will extra capacity help? | Check actual demand, time waiting, transfer size, useful completed results and impact on the person using the host. Report missing measurements as unknown |

## Test the claim safely

- **Live session** — Reconnect the viewer to the same host. A clean replacement desktop still loses the old sign-in. Report viewer recovery separately from host loss.
- **Independent work** — With permission, test one representative input on the alternate and compare the result and end-to-end time. Include transfer and startup. Skip an incompatible model even when the computer is idle.
- **Writable service** — Identify the authoritative writer, verified backup age and last isolated restore test. Without proof of a safe switchover, report manual recovery. Never start a competing writer or disconnect a working route to demonstrate failure.

Return one row per task with **used by**, **runs on**, **last successful use**, **host lost**, **recovery evidence** and **smallest useful change**. Mark proposed, configured and tested actions separately. Name any interruption or new access the change would require. Recommend leaving capacity unused when it adds no benefit.

[Performance](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#performance) · [File replication](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/FLEETFILES-IMPLEMENTATION.md#replication-and-reconnect-recovery) · [Design goals for placement](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/OPERATION-PROMISE.md#candidate-selection)
