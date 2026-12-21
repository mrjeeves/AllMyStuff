<script lang="ts">
  import { appIcon } from "../../fleet-apps";
  import { onMount, untrack } from "svelte";
  import { startReview, identifying, labels, type Permission, type ReviewRow } from "../../app-permissions";
  import { permissions } from "../../app-permissions.svelte";
  import type { Installation } from "../../fleet-apps";
  import AppPermissionFields from "./AppPermissionFields.svelte";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {
    record,
    requests,
    required,
    save,
    dismiss,
  }: {
    record: Installation;
    requests: Permission[];
    required?: Permission;
    save: (rows: ReviewRow[]) => string;
    dismiss: () => void;
  } = $props();

  const def = $derived(record.app);
  const remember = $derived(permissions.preferences.mode === "ask" && !!record.instance);
  // Keep edits private to this dialog until the user confirms the entire set.
  let rows = $state(untrack(() => startReview(requests, permissions.preferences, remember)));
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
    <AppIcon id={appIcon(def)} size={46} />
    <div>
      <div class="identity"><Icon name="shield" size={15} />AllMyStuff · App permissions</div>
      <h2 id="access-title">{def.name}</h2>
    </div>
  </header>
  <small
    >{def.id} · v{def.version} · {def.publisher ? def.publisher + " (unverified)" : "Unsigned definition"}</small
  >

  <AppPermissionFields {record} bind:rows {required} {remember} />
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
  footer {
    display: flex;
    align-items: center;
    gap: 0.65rem;
  }
  header {
    margin-bottom: 0.45rem;
    gap: 0.9rem;
  }
  header > div {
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
  header + small {
    display: block;
    margin-bottom: 0.9em;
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
  footer {
    justify-content: space-between;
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
  }
</style>
