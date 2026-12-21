<script lang="ts">
  import { offersBrowser } from "../../fleet-apps";
  import { app } from "../../store.svelte";
  import {
    identifying,
    permissionTitle,
    attachment,
    permissionReason,
    type Permission,
    type ReviewRow,
  } from "../../app-permissions";
  import type { Installation } from "../../fleet-apps";
  import GrantDuration from "../settings/GrantDuration.svelte";
  let {
    record,
    serverName,
    rows = $bindable(),
    required,
    remember,
    blocked = false,
  }: {
    record: Installation;
    serverName?: string;
    rows: ReviewRow[];
    required?: Permission;
    remember: boolean;
    blocked?: boolean;
  } = $props();
  const hostLabel = (id: string) => (app.isMe(id) ? "this device" : (app.machineByAnyId(id)?.label ?? id));
  const answers = ["Later", "Block", "Allow"] as const;
</script>

<section>
  {#each rows as row (row.permission)}
    {@const label = permissionTitle(record, row.permission)}
    {@const essential =
      row.permission === required ||
      attachment(record, row.permission)?.optional === false ||
      (row.permission === "service.use" && (!!record.app.client?.server || !!record.app.setup)) ||
      (row.permission === "binary.launch" && !offersBrowser(record))}
    <div class="row">
      <div class="request">
        <div class="title">
          <strong>{row.permission === "service.use" && serverName ? "Connect to " + serverName : label}</strong>
          <small class:required={essential}>{essential ? "Required" : "Optional"}</small>
        </div>
        <p>
          {#if identifying(row.permission)}<q>{permissionReason(record, row.permission, hostLabel)}</q
            >{:else}{permissionReason(record, row.permission, hostLabel)}{/if}
        </p>
      </div>
      {#if blocked}
        <small>Blocked by device policy</small>
      {:else}
        <div class="controls">
          <div class="options" role="group" aria-label={label}>
            {#each answers as answer}
              <button
                aria-pressed={row.answer === answer}
                class:allow={answer === "Allow"}
                class:block={answer === "Block"}
                onclick={() => (row.answer = answer)}>{answer}</button
              >
            {/each}
          </div>
          {#if remember}
            <GrantDuration
              label={label + " duration"}
              value={row.duration}
              change={(v) => (row.duration = v)}
              once={() => (row.duration = null)}
            />
          {/if}
        </div>
      {/if}
    </div>
  {/each}
</section>

<style>
  .title,
  .controls {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    justify-content: space-between;
  }

  .title strong {
    min-width: 0;
  }
  small,
  p {
    color: var(--ink-soft);
    font-size: 0.92em;
    line-height: 1.4;
  }
  section {
    container: permissions / inline-size;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 1rem;
    margin: 0;
  }
  .row {
    padding: 0.78em 1em;
    display: grid;
    align-items: center;
    gap: 0.55rem;
    overflow-wrap: anywhere;
  }
  .row + .row {
    border-top: 1px solid var(--line-strong);
  }

  .title strong {
    font-size: 1.06em;
  }
  .required {
    color: var(--accent-ink);
  }
  .row p {
    margin: 0.2em 0 0;
  }
  .controls {
    flex-wrap: wrap;
    gap: 0.55em;
    font-size: 0.96em;
  }
  .options {
    display: flex;
    align-items: stretch;
    padding: 3px;
    background: var(--surface-2);
    border-radius: 0.7rem;
    min-height: 2.4rem;
  }
  .options button {
    background: none;
    color: var(--ink-soft);
    cursor: pointer;
    font: inherit;
    font-weight: 600;
    padding: 0.4em 0.9em;
    white-space: nowrap;
    border: 0;
    border-radius: 0.55rem;
  }
  .options button:hover {
    color: var(--ink);
  }
  .options button[aria-pressed="true"] {
    color: var(--ink);
    background: var(--surface);
    box-shadow: 0 1px 4px #0003;
  }
  .options .allow[aria-pressed="true"] {
    background: #127353;
    color: white;
  }
  .options .block[aria-pressed="true"] {
    background: #ae344d;
    color: white;
  }
  .options button:focus-visible {
    outline: 2px solid var(--accent-ink);
  }

  @container permissions (min-width:31rem) {
    .row {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 1rem;
    }
    .title {
      justify-content: start;
      gap: 0.5em;
      flex-wrap: wrap;
    }
    .title strong {
      font-size: 1em;
    }
    .title small {
      font-size: 0.83em;
    }
    .controls {
      font-size: 0.9em;
      flex-wrap: nowrap;
    }
    .controls :global(select) {
      padding: 0.65em 0.35em;
      field-sizing: content;
      min-width: 7.6em;
      max-width: 10.5em;
    }
    .options button {
      padding: 0.45em 0.65em;
    }
  }
  @container permissions (max-width: 27em) {
    .row {
      padding: 0.62rem;
    }
    .options button {
      padding: 0.4em 0.38em;
      flex: 1 0 auto;
    }
    .controls {
      font-size: 0.92em;
      gap: 0.4em;
    }
    .options {
      flex: 1 0 auto;
    }
    .controls :global(select) {
      padding: 0.52em 0.24em;
      field-sizing: content;
      min-width: 6.3em;
    }
  }
  @container permissions (max-width: 275px) {
    .controls :global(select) {
      max-width: none;
      width: 100%;
    }
    .options {
      flex-basis: 100%;
    }
  }
</style>
