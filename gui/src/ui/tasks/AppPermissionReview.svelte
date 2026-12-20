<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { durationOf, identifying, labels, type Permission, type ReviewRow } from "../../app-permissions";
  import { permissions } from "../../app-permissions.svelte";
  import type { Installation } from "../../fleet-apps";
  import GrantDuration from "../settings/GrantDuration.svelte";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {
    record,
    requests,
    required,
    reason,
    save,
    dismiss,
  }: {
    record: Installation;
    requests: Permission[];
    required?: Permission;
    reason: (p: Permission) => string | undefined;
    save: (rows: ReviewRow[]) => string;
    dismiss: () => void;
  } = $props();

  const def = $derived(record.app);
  const answers = ["Later", "Block", "Allow"] as const;
  const remember = $derived(permissions.preferences.mode === "ask" && !!record.instance);
  // Keep edits private to this dialog until the user confirms the entire set.
  let rows = $state<ReviewRow[]>(
    untrack(() =>
      requests.map((permission) => ({
        permission,
        answer: "Later",
        duration: remember ? durationOf(permissions.preferences.duration) : null,
      }))
    )
  );
  let dialog: HTMLDialogElement;
  let error = $state("");
  const changed = $derived(rows.some((r) => r.answer !== "Later"));
  const gate = $derived(rows.find((r) => r.permission === required));
  onMount(() => dialog.showModal());

  function apply() {
    if (!changed) return;
    error = save(rows);
    if (!error) dialog.close();
  }
</script>

<dialog bind:this={dialog} aria-labelledby="access-title" onclose={dismiss}>
  <header>
    <AppIcon id={def.view} size={46} />
    <div>
      <div class="identity"><Icon name="shield" size={15} />AllMyStuff · App permissions</div>
      <h2 id="access-title">{def.name}</h2>
    </div>
  </header>
  <small
    >{def.id} · v{def.version} · {def.publisher ? def.publisher + " (unverified)" : "Unsigned definition"}</small
  >

  <section>
    {#each rows as row (row.permission)}
      {@const label = labels[row.permission]}
      <div class="row">
        <div class="title">
          <strong>{label}</strong>
          <small class:required={row.permission === required}
            >{row.permission === required ? "Required" : "Optional"}</small
          >
        </div>
        <p>
          {#if identifying(row.permission)}<q>{reason(row.permission)}</q>{:else}{reason(row.permission)}{/if}
        </p>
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
      </div>
    {/each}
  </section>
  {#if rows.some((r) => identifying(r.permission))}
    <p>Names appear only in this app on this device. They stay out of messages and invitations.</p>
  {/if}
  <p>
    {remember
      ? "Later leaves access off. Change saved choices in Settings → Apps."
      : "Choices last until you leave this app."}
  </p>
  {#if changed && gate && gate.answer !== "Allow"}<p role="status">
      {def.name} needs {labels[gate.permission].toLowerCase()} to open.
    </p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <footer>
    <button class="btn" onclick={() => dialog.close()}>Cancel</button>
    <button class="btn primary" disabled={!changed} onclick={apply}>Save choices</button>
  </footer>
</dialog>

<style>
  dialog {
    margin: auto;
    width: min(32rem, 94vw);
    max-height: 92dvh;
    overflow: auto;
    overscroll-behavior: contain;
    padding: clamp(1rem, 3vw, 1.4rem) clamp(1rem, 3vw, 1.4rem) 0;
    border: 1px solid var(--line-strong);
    border-radius: 1.25rem;
    background: var(--surface);
    color: var(--ink);
    overflow-wrap: anywhere;
    box-shadow: 0 20px 68px #0004;
  }
  dialog::backdrop {
    background: #090818af;
    backdrop-filter: blur(6px);
  }
  header,
  .identity,
  .title,
  .controls,
  footer {
    display: flex;
    align-items: center;
    gap: 0.65rem;
  }
  header {
    margin-bottom: 0.45rem;
    gap: 0.9rem;
  }
  header > div,
  .title strong {
    min-width: 0;
  }
  .identity {
    gap: 0.35rem;
    color: var(--accent-ink);
    font-size: 0.87em;
    font-weight: 600;
  }
  h2 {
    margin: 0.12em 0 0;
    line-height: 1.2;
    font-size: 1.4em;
    letter-spacing: -0.025em;
  }
  small,
  p {
    color: var(--ink-soft);
    font-size: 0.92em;
    line-height: 1.4;
  }
  p {
    margin: 0.55em 0;
  }
  section {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 1rem;
    margin: 1em 0;
  }
  .row {
    padding: 0.9em 1em;
  }
  .row + .row {
    border-top: 1px solid var(--line-strong);
  }
  .title,
  .controls,
  footer {
    justify-content: space-between;
  }
  .title strong {
    font-size: 1.06em;
  }
  .required {
    color: var(--accent-ink);
  }
  .row p {
    margin: 0.3em 0 0.7em;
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
  footer {
    position: sticky;
    bottom: 0;
    background: var(--surface);
    padding: 0.75em 0 1.15em;
  }
  [role="alert"] {
    color: var(--warn);
  }
  @media (max-width: 480px) {
    dialog {
      font-size: 0.94rem;
      max-height: 95dvh;
      padding: 0.9rem 0.9rem 0;
    }
    .row {
      padding: 0.75rem;
    }
    .options button {
      padding: 0.4em 0.42em;
      flex: 1 0 auto;
    }
    .controls {
      font-size: 0.9rem;
      gap: 0.4em;
    }
    .options {
      flex: 1 0 auto;
    }
    .controls :global(select) {
      padding: 0.52em 0.24em;
      field-sizing: content;
      min-width: 6.6em;
    }
  }
  @media (max-width: 349px) {
    .controls :global(select) {
      max-width: none;
      width: 100%;
    }
    .options {
      flex-basis: 100%;
    }
  }
</style>
