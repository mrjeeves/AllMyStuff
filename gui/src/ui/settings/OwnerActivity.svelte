<script lang="ts">
  import { tick } from "svelte";
  import { activity, events, groups, operations } from "../../security-activity.svelte";
  import { label } from "../../owner-desk.svelte";
  import SecuritySwitch from "./SecuritySwitch.svelte";
  import Icon from "../tasks/Icon.svelte";
  let { selected }: { selected: string } = $props();
  let open = $state(false),
    alerts = $state(false);
  let filter = $state<"" | keyof typeof groups>("");
  const items = $derived(activity.rows());
  const shown = $derived(items.filter((row) => !filter || events[row.kind][0] === filter));
  const keys = Object.keys(groups) as (keyof typeof groups)[];
  let container = $state<HTMLElement>();
  $effect(() => {
    if (selected.startsWith("activity-")) {
      open = true;
      filter = "";
      alerts = false;
      void tick().then(() =>
        (container?.querySelector(".highlight") ?? container)?.scrollIntoView({ block: "center" }),
      );
    }
  });
</script>

<section bind:this={container} aria-label="Owner security activity">
  <div class="bar">
    <button
      class="summary"
      aria-expanded={open}
      onclick={() => {
        open = !open;
        alerts = false;
      }}
    >
      <span class="icon"><Icon name="shield" size={21} /></span>
      <span>Security activity<small>Owners only · {items.length} recent</small></span>
      <span class:down={open}><Icon name="next" size={17} /></span>
    </button>
    <button
      class="btn small"
      aria-expanded={alerts}
      onclick={() => {
        alerts = !alerts;
        open = true;
      }}><Icon name="bell" size={16} />Alerts</button
    >
  </div>
  {#if open}
    {#if alerts}
      <div class="alert-options">
        <b>Notify me on this device</b>
        <p>
          Turn off an alert to keep the history without a notification. Approval requests still wait in Fleet
          Authenticator.
        </p>
        {#each keys as k}
          <SecuritySwitch
            title={groups[k]}
            checked={activity.enabled(k)}
            change={(value) => activity.toggle(k, value)}
          />
        {/each}
      </div>
    {/if}
    <div class="filter">
      <label
        >Show <select bind:value={filter}
          ><option value="">All activity</option>{#each keys as k}<option value={k}>{groups[k]}</option
            >{/each}</select
        ></label
      >
    </div>
    <div class="feed">
      {#each shown as row (row.source + row.id)}
        {@const group = events[row.kind][0]}
        <div class="item" class:highlight={"activity-" + row.id === selected}>
          <span class="icon" class:warn={group === "failures"}
            ><Icon
              name={group === "registration" ? "devices" : group === "requests" ? "bell" : "lock"}
              size={17}
            /></span
          >
          <div>
            <strong>{events[row.kind][1]}</strong>
            <small
              >{label(row.source)}{row.requester && row.requester !== row.source
                ? " · Requested by " + label(row.requester)
                : ""}{row.action ? " · " + operations[row.action] : ""}{row.target
                ? " · " + label(row.target)
                : ""}</small
            >
          </div>
          <time
            >{new Date(row.at).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}</time
          >
        </div>
      {:else}<p>No matching activity yet.</p>{/each}
    </div>
    <p>
      Each device reports its last 32 events from the past 30 days when connected. Check Devices to confirm a
      roster change.
    </p>
  {/if}
  {#if activity.warning}<p role="alert">
      Couldn’t save activity on this device. Check available storage.
    </p>{/if}
</section>

<style>
  section {
    padding: 1rem 1.2rem;
    border-radius: 1.15rem;
    border: 1px solid var(--line);
    background: var(--surface);
    min-width: 0;
    --tone: var(--owner);
  }
  .bar,
  .summary,
  .item {
    display: flex;
    gap: 0.8rem;
    align-items: center;
  }
  .summary {
    background: none;
    cursor: pointer;
    color: inherit;
    border: none;
    padding: 0;
    font: inherit;
    text-align: left;
    font-weight: 700;
  }
  .summary,
  .summary span:nth-child(2),
  .item div {
    flex: 1;
    min-width: 0;
  }
  .icon {
    display: grid;
    place-items: center;
    color: var(--tone);
    background: color-mix(in srgb, var(--tone) 11%, transparent);
    border-radius: 0.75rem;
    min-width: 2.3rem;
    height: 2.3rem;
  }
  .warn {
    --tone: var(--danger);
  }
  .down {
    transform: rotate(90deg);
  }
  small,
  p,
  time {
    display: block;
    font-size: 0.85rem;
    color: var(--ink-soft);
    font-weight: 400;
    margin: 0.18rem 0 0;
    line-height: 1.4;
  }
  .filter,
  .alert-options {
    margin: 1rem 0 0.5rem;
    border-top: 1px solid var(--line);
    padding-top: 0.8rem;
  }
  .filter select {
    color: inherit;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    padding: 0.45rem;
    font: inherit;
    margin-left: 0.4rem;
    max-width: 80%;
  }
  .feed {
    max-height: 22rem;
    overflow: auto;
    margin: 0.4rem 0 0.8rem;
  }
  .item {
    padding: 0.7rem 0;
    border-top: 1px solid var(--line);
    font-size: 0.93rem;
  }
  .highlight {
    background: color-mix(in srgb, var(--tone) 10%, transparent);
  }
  @container pins (max-width:32rem) {
    .bar,
    .summary {
      gap: 0.45rem;
    }
    .item {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.1rem 0.5rem;
    }
    time {
      grid-column: 2;
    }
    .summary .icon {
      display: none;
    }
  }
</style>
