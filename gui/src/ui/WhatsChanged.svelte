<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { isMobile, openExternal } from "../tauri";
  import { releaseItems, releaseKey, releaseVersion } from "../whats-changed";
  import Icon from "./tasks/Icon.svelte";

  const items = releaseItems(app.browserWorkspace ? "web" : isMobile() ? "mobile" : "desktop");
  const url = "https://github.com/mrjeeves/AllMyStuff/releases/tag/v" + releaseVersion;
  let dialog: HTMLDialogElement;

  onMount(() => {
    dialog.showModal();
    try { localStorage.setItem(releaseKey, "seen"); } catch { /* Settings still works. */ }
  });
</script>

<dialog bind:this={dialog} aria-labelledby="changes-title" onclose={() => app.whatsChangedOpen = false}>
  <header>
    <div>
      <strong>AllMyStuff {releaseVersion}</strong>
      <h2 id="changes-title">What’s changed</h2>
    </div>
    <button class="close" aria-label="Close" onclick={() => dialog.close()}><Icon name="close" size={20}/></button>
  </header>
  <div class="notes">
    {#each items as item}
      <div class="change">
        <span><Icon name={item.icon} size={21} /></span>
        <div><h3>{item.title}</h3><p>{item.detail}</p></div>
      </div>
    {:else}
      <p>AllMyStuff {releaseVersion} is ready to use. See the full release notes for details.</p>
    {/each}
  </div>
  <footer>
    <button class="details" onclick={() => openExternal(url)}>Full release notes <Icon name="popout" size={15}/></button>
    <button class="btn primary" onclick={() => dialog.close()}>Got it</button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(33rem, calc(100vw - 1.5rem));
    max-height: calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    margin: auto;
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: 1.25rem;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-lg);
    --gutter: clamp(1rem, 4vw, 1.4rem);
  }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: #060514b8; }
  header, footer, .change, .details, .close, .change span {
    display: flex;
    align-items: center;
    gap: .75rem;
  }
  header, footer { justify-content: space-between; padding: 1rem var(--gutter); }
  header {
    background: linear-gradient(115deg, var(--accent-soft), transparent);
    border-bottom: 1px solid var(--line);
  }
  strong { font-size: .8rem; color: var(--accent-ink); }
  h2 { margin: .15rem 0 0; font-size: 1.55rem; letter-spacing: -.035em; }
  .close, .details { background: transparent; color: var(--ink-soft); border: none; cursor: pointer; padding: 0; }
  .close { justify-content: center; width: 40px; height: 40px; border-radius: 50%; }
  .close:hover { background: var(--surface-2); color: var(--ink); }
  .notes { padding: 0 var(--gutter); overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
  .change { align-items: start; padding: 1rem 0; }
  .change + .change, footer { border-top: 1px solid var(--line); }
  .change span {
    justify-content: center;
    flex: 0 0 2.2rem;
    height: 2.2rem;
    color: var(--accent-ink);
    background: var(--accent-soft);
    border-radius: .7rem;
  }
  h3 { font-size: .97rem; margin: 0; line-height: 1.3; }
  p { margin: .28rem 0 0; font-size: .86rem; line-height: 1.48; color: var(--ink-soft); }
  .notes > p { margin: 1rem 0; }
  .details { gap: .4rem; font-size: .84rem; text-align: left; }
  .details:hover { color: var(--accent-ink); }
  .primary { min-width: 6rem; min-height: 40px; justify-content: center; }
  @media (max-height: 430px) {
    header, footer { padding-block: .45rem; }
    h2 { font-size: 1.15rem; }
  }
</style>
