<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { AccessChange } from "../share-access";
  import Icon from "./tasks/Icon.svelte";

  let { audience, entries, cancel, confirm, connecting = false }: {
    audience: string;
    entries: AccessChange[];
    cancel: () => void;
    confirm: () => void;
    connecting?: boolean;
  } = $props();
  let dialog: HTMLDialogElement;
  let title: HTMLHeadingElement;
  let final = $state(false);
  let understood = $state(false);
  const terminal = $derived(entries.some(row => row.access.includes("Terminal")));
  const remote = $derived(entries.some(row => row.access.some(item => item !== "Terminal")));
  const permission = $derived(terminal ? remote ? "Remote Control and Terminal" : "Terminal" : "Remote Control");
  onMount(() => {
    dialog.showModal();
    title.focus();
    return () => dialog.close();
  });
  async function proceed() {
    final = true;
    await tick();
    title.focus();
    dialog.scrollTop = 0;
  }
</script>

<dialog bind:this={dialog} aria-labelledby="risk-heading" oncancel={e => { e.preventDefault(); cancel(); }}>
  <header><Icon name="alert" size={18}/> Device access · {final ? "2 of 2" : "1 of 2"}</header>
  <h2 id="risk-heading" bind:this={title} tabindex="-1">{final ? "Confirm ongoing access" : "Do they need ongoing access?"}</h2>
  {#if !final}
    <p>Sharing {permission} with <strong>{audience}</strong> lasts until you revoke it. Consider what they need to do first.</p>
    <div class="options">
      <div><Icon name="rooms"/><div><strong>Chat or call</strong><p>Send a file or share just one window during a call.</p></div></div>
      <div><Icon name="support"/><div><strong>Support</strong><p>Invite someone to help you in a session you can end.</p></div></div>
      <div><Icon name="shield"/><div><strong>External management</strong><p>For a trusted administrator, review External managers in Fleet settings. This can include files, screens and terminals across your fleet.</p></div></div>
    </div>
    <footer>
      <button class="btn" onclick={cancel}>Go back</button>
      <button class="btn continue" onclick={proceed}>Continue with {permission}</button>
    </footer>
  {:else}
    <p><strong>{audience}</strong> can use this access from current and future devices, even when you’re away.</p>
    <div class="scope">
      {#each entries as entry}
        <div><strong>{entry.device}</strong><p>{entry.access.join(" · ")}</p></div>
      {/each}
    </div>
    {#if remote}
      <p><strong>Remote Control</strong> can expose private information. With keyboard and mouse access they can operate apps as you.</p>
    {/if}
    {#if terminal}
      <p class="danger"><strong>Terminal can run commands without showing you a screen.</strong> They could copy or delete files, install software or change settings with the terminal account’s permissions.</p>
    {/if}
    <label><input type="checkbox" bind:checked={understood}/> I trust this recipient with ongoing {permission} access.</label>
    <footer>
      <button class="btn" onclick={cancel}>Cancel</button>
      <button class="btn grant" disabled={!understood} onclick={confirm}>{connecting ? "Allow & connect" : "Grant " + permission}</button>
    </footer>
  {/if}
</dialog>

<style>
  dialog {width:min(31rem,94vw); max-height:90dvh; padding:1.4em; border-radius:var(--r-lg);
    color:var(--ink); border:1px solid var(--line-strong); background:var(--surface); box-shadow:var(--shadow-lg);
    line-height:1.45; overflow-wrap:anywhere; overscroll-behavior:contain}
  dialog::backdrop {background:#04040cd1}
  header,footer,label,.options>div {display:flex;gap:.75em;align-items:center}
  header,.continue {color:#ffcb88;font-weight:700}
  header {font-size:.88em}
  h2 {font-size:1.38em;letter-spacing:-.025em;margin:.5em 0;outline:none}
  p {font-size:.94em;color:var(--ink-soft);margin:.55em 0 0}
  strong {color:var(--ink)}
  .options,.scope {padding:0 1em;margin:1em 0;border-radius:var(--r-md);background:var(--bg);border:1px solid var(--line)}
  .options>div,.scope>div {padding:.85em 0;align-items:flex-start}
  .options>div+div,.scope>div+div {border-top:1px solid var(--line)}
  .options :global(svg) {margin-top:.14em;color:var(--accent-ink)}
  .options p,.scope p {margin:0}
  .danger,.danger strong {color:#ffadb4}
  label {cursor:pointer;font-weight:600;padding:1em 0 0}
  input {width:1.25em;height:1.25em;flex:none;accent-color:var(--accent)}
  footer {justify-content:space-between;flex-wrap:wrap;margin-top:1.25em}
  footer button {white-space:normal;min-height:2.7em}
  .continue {border-color:#84532b;background:#301f19}
  .grant:enabled {background:#b42f47;border-color:#f37587;color:white}
</style>
