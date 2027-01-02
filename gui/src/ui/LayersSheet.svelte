<script lang="ts">
  import { onMount } from "svelte";
  import { openExternal } from "../tauri";
  import HelpTips from "./HelpTips.svelte";
  import WhatsChanged from "./WhatsChanged.svelte";

  let { onclose, onsetup }: { onclose: () => void; onsetup: () => void } = $props();
  let dialog: HTMLDialogElement;
  let tipsButton: HTMLButtonElement;
  let page = $state<"tips" | "how" | "changes">("tips");
  let network = $state<"internet" | "local">("internet");
  let backdropPressed = false;

  onMount(() => {
    dialog.showModal();
    tipsButton.focus();
  });

  function openSetup() {
    dialog.close();
    onsetup();
  }

  function openGuideLink(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    event.preventDefault();
    void openExternal(event.currentTarget.href);
  }
</script>

<dialog bind:this={dialog} aria-label="AllMyStuff help" {onclose}
  onpointerdown={(event) => (backdropPressed = event.target === dialog)}
  onclick={(event) => { if (backdropPressed && event.target === dialog) dialog.close(); }}>
  <div class="guide">
    <button class="btn close" aria-label="Close help" onclick={() => dialog.close()}>×</button>
    <div class="pages" role="group" aria-label="Help pages">
      <button class="btn" aria-pressed={page === "tips"} bind:this={tipsButton} onclick={() => page = "tips"}>Help & tips</button>
      <button class="btn" aria-pressed={page === "how"} onclick={() => page = "how"}>How it works</button>
      <button class="btn" aria-pressed={page === "changes"} onclick={() => page = "changes"}>What’s Changed</button>
    </div>
    {#if page === "tips"}
      <HelpTips close={() => dialog.close()} />
    {:else if page === "changes"}
      <WhatsChanged embedded />
    {:else}
    <header class="intro">
      <div class="intro-copy">
        <h1>How your devices connect</h1>
        <p>You’re on your laptop and the Projects folder is on your studio PC. AllMyStuff helps your laptop find the PC, then checks whether you can open the folder.</p>
        <button class="guide-link" onclick={openSetup}>Connect your first device <span aria-hidden="true">→</span></button>
      </div>

      <fieldset class="connection-example">
        <legend>Your laptop and studio PC</legend>
        <div class="picker">
          <label><input type="radio" name="connection-example" value="internet" bind:group={network} /><span>Across the internet</span></label>
          <label><input type="radio" name="connection-example" value="local" bind:group={network} /><span>On the same network</span></label>
        </div>
        <div class="network-map" class:local={network === "local"} aria-hidden="true">
          <div class="discovery-path"></div>
          <span class="meeting-point">{network === "local" ? "Local discovery" : "Shared venue"}</span>
          <div class="data-path"><span>Direct link</span></div>
          <div class="computer laptop">
            <span class="machine"><span class="screen"></span></span>
            <span>Your laptop</span>
          </div>
          <div class="computer desktop">
            <span class="machine"><span class="screen"></span></span>
            <span>Studio PC</span>
          </div>
        </div>
        <p class="caption" aria-live="polite">
          {#if network === "local"}
            Your laptop can discover the PC on the local network and connect directly. They can keep working together even if the internet goes down.
          {:else}
            The venue introduces the two computers. They try a direct connection first. If that route is blocked, a relay carries their encrypted traffic.
          {/if}
        </p>
      </fieldset>
    </header>

    <div class="guide-body">
      <div class="concepts">
        <section aria-labelledby="connection-discovery-title">
          <h2 id="connection-discovery-title">How do the devices find each other?</h2>
          <dl>
            <dt class="venue">Venue</dt>
            <dd>The servers your devices use to find each other online. AllMyStuff comes with a shared venue configured.</dd>
            <dt class="mesh">Mesh</dt>
            <dd>A named group of devices. If both computers join the <strong>Studio</strong> mesh at the same venue, they can find each other there.</dd>
          </dl>
        </section>
        <section aria-labelledby="connection-access-title">
          <h2 id="connection-access-title">Who can open the folder?</h2>
          <dl>
            <dt class="fleet">Fleet</dt>
            <dd>The devices you own and have claimed in AllMyStuff. Claim your studio PC and laptop in the same fleet to use your files across both.</dd>
            <dt class="sharing">Sharing</dt>
            <dd>A teammate on the Studio mesh needs your permission. Share the <strong>Projects</strong> folder with them and they can open it from their devices. You can revoke access any time.</dd>
          </dl>
        </section>
      </div>

      <section class="details" aria-labelledby="connection-details-title">
        <h2 id="connection-details-title">A closer look</h2>
        <div class="questions">
          <details>
            <summary>How do I add a computer on the same network? <span aria-hidden="true"></span></summary>
            <p>On the new computer, choose <strong>Join my fleet</strong> and make it claimable. On the computer you already own, choose <strong>Add device</strong> in Home, then <strong>Other device</strong>. Check the name before you claim it. <button class="guide-link inline" onclick={openSetup}>Open Fleet setup</button></p>
          </details>
          <details>
            <summary>What do the connection servers do? <span aria-hidden="true"></span></summary>
            <p>Signaling introduces the devices. STUN helps them find a direct route. If that route is blocked, TURN can relay the connection. Traffic stays encrypted end to end.</p>
          </details>
          <details>
            <summary>Can I run my own venue? <span aria-hidden="true"></span></summary>
            <p>Yes. Use a computer you keep online and point your devices at its servers. The <a href="https://allmystuff.works/self-host/" onclick={openGuideLink}>self-hosting guide</a> walks through setup. <a href="https://allmystuff.works/service/#private-line" onclick={openGuideLink}>Private Line</a> is the planned managed option.</p>
          </details>
          <details>
            <summary>Why call it a venue? <span aria-hidden="true"></span></summary>
            <p>Imagine visiting a museum with a group. The museum is the venue and matching lanyards help the group find each other, like a mesh. The devices in your backpack belong to you, like your fleet. Lending something to a friend is sharing.</p>
          </details>
        </div>
      </section>
    </div>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(1080px, calc(100% - 2rem));
    max-width: none;
    max-height: calc(100vh - 2rem);
    max-height: calc(100dvh - 2rem);
    padding: 0;
    overflow: auto;
    overscroll-behavior: contain;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
  }
  dialog::backdrop { background: rgb(5 4 12 / 0.72); }
  .guide {
    --gutter: clamp(1rem, 3vw, 2.75rem);
    --direct: var(--m-input);
  }
  .pages {
    display: flex;
    gap: .5rem;
    flex-wrap: wrap;
    padding: 1rem 3.6rem 1rem var(--gutter);
    border-bottom: 1px solid var(--line);
  }
  .pages button[aria-pressed=true] { background: var(--surface-2); color: var(--accent-ink); border-color: currentColor; }
  .close {
    position: sticky;
    z-index: 1;
    top: 0.75rem;
    display: grid;
    place-items: center;
    width: 2.15rem;
    height: 2.15rem;
    margin: 0.75rem 0.75rem -2.9rem auto;
    padding: 0;
    font-size: 1.25rem;
    line-height: 1;
  }
  .intro {
    display: grid;
    grid-template-columns: minmax(0, 0.86fr) minmax(0, 1fr);
    gap: clamp(1.4rem, 4vw, 3.25rem);
    align-items: center;
    padding: 2.75rem var(--gutter) 2.25rem;
    border-bottom: 1px solid var(--line);
    background: radial-gradient(ellipse at 85% 16%, var(--bg-grad-a), transparent 74%), var(--surface);
  }
  h1, h2, p, dl, dd { margin: 0; }
  h1 {
    max-width: 12ch;
    font-size: clamp(2.05rem, 4.2vw, 3.6rem);
    font-weight: 800;
    line-height: 1.02;
    letter-spacing: -0.045em;
  }
  h1:focus { outline: none; }
  .intro-copy p {
    max-width: 38ch;
    margin-block: 1.1rem 0.9rem;
    color: var(--ink-soft);
    font-size: clamp(0.94rem, 1.47vw, 1.1rem);
    line-height: 1.55;
  }
  .guide-link, a { color: var(--accent-ink); }
  .guide-link {
    display: inline-flex;
    gap: 0.55rem;
    align-items: center;
    padding: 0.3rem 0;
    border: 0;
    background: transparent;
    font-weight: 720;
  }
  .guide-link:hover, a { text-decoration: underline; text-underline-offset: 0.15em; }
  .guide-link.inline { display: inline; padding: 0; text-decoration: underline; text-underline-offset: 0.15em; }
  .connection-example {
    min-width: 0;
    margin: 0;
    padding: 0.75rem clamp(0.75rem, 2vw, 1.55rem) 1.15rem;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
  }
  legend {
    margin-left: -0.35rem;
    padding-inline: 0.35rem;
    font-weight: 750;
  }
  .picker {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--bg);
  }
  .picker label { position: relative; cursor: pointer; }
  .picker input { position: absolute; width: 1px; height: 1px; opacity: 0; }
  .picker span {
    display: block;
    padding: 0.4rem 0.6rem;
    border: 1px solid transparent;
    border-radius: 4px;
    color: var(--ink-soft);
    font-size: 0.8rem;
  }
  .picker input:checked + span {
    color: var(--ink);
    background: var(--violet-soft);
    border-color: var(--c-share);
  }
  .picker input:focus-visible + span { outline: 2px solid var(--accent-ink); outline-offset: 1px; }
  .network-map {
    --inset: 20%;
    position: relative;
    height: 10.5rem;
    margin-block: 0.55rem;
    border-radius: var(--r-sm);
    color: var(--c-venue-ink);
    background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.35px);
    background-size: 14px 14px;
  }
  .network-map.local { color: var(--direct); }
  .meeting-point {
    position: absolute;
    top: 0.9rem;
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    padding: 0.25rem 0.55rem;
    border: 1px solid currentColor;
    border-radius: 5px;
    background: var(--surface-2);
    font: 0.76rem/1.4 var(--mono);
  }
  .discovery-path {
    position: absolute;
    inset: 1.72rem var(--inset) auto;
    height: 3.6rem;
    border: 1px dashed currentColor;
    border-bottom: 0;
    border-radius: 12px 12px 0 0;
  }
  .local .discovery-path {
    inset: 0.35rem 2% 0;
    height: auto;
    border: 0;
    border-radius: var(--r-sm);
    background: color-mix(in oklab, var(--direct) 6%, transparent);
  }
  .data-path {
    position: absolute;
    top: 5.65rem;
    left: var(--inset);
    right: var(--inset);
    border-top: 2px solid var(--direct);
    color: var(--direct);
    text-align: center;
  }
  .data-path span {
    display: inline-block;
    margin-top: 0.22rem;
    padding-inline: 0.2rem;
    background: var(--surface);
    white-space: nowrap;
    font: 0.68rem/1.4 var(--mono);
  }
  .computer {
    position: absolute;
    top: 4.35rem;
    display: grid;
    justify-items: center;
    gap: 0.35rem;
    transform: translateX(-50%);
    white-space: nowrap;
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: 700;
  }
  .laptop { left: var(--inset); }
  .desktop { left: calc(100% - var(--inset)); }
  .machine {
    position: relative;
    width: 4.65rem;
    height: 3rem;
    color: var(--c-mesh-ink);
  }
  .desktop .machine { color: var(--c-share-ink); }
  .screen {
    position: absolute;
    inset: 0 0.34rem 0.6rem;
    border: 3px solid var(--bg);
    border-radius: 4px;
    outline: 1px solid currentColor;
    background: linear-gradient(143deg, transparent 47%, rgb(255 255 255 / 0.23) 49%, transparent 78%),
      linear-gradient(145deg, #4a284c, #99316a 53%, #49246a);
  }
  .desktop .screen {
    inset-inline: 0.12rem;
    background: linear-gradient(143deg, transparent 47%, rgb(255 255 255 / 0.23) 49%, transparent 78%),
      linear-gradient(145deg, #292751, #6453a4 53%, #354d7e);
  }
  .machine::after, .desktop .machine::before {
    content: "";
    position: absolute;
    background: currentColor;
  }
  .machine::after {
    inset: auto 0 0.25rem;
    height: 0.2rem;
    border-radius: 1px 1px 5px 5px;
  }
  .desktop .machine::after { inset: auto 32% 0.08rem; }
  .desktop .machine::before { inset: auto 46% 0.25rem; height: 0.32rem; }
  .caption, dd, .questions p { color: var(--ink-soft); font-size: 0.875rem; line-height: 1.55; }
  .caption { min-height: 3.1em; }

  .guide-body { padding: 1.8rem var(--gutter) 2.25rem; }
  .concepts, .details { display: grid; gap: 1rem clamp(1.25rem, 4vw, 3.25rem); }
  .concepts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  h2 {
    margin-bottom: 0.8rem;
    font-size: clamp(1.13rem, 2vw, 1.48rem);
    line-height: 1.25;
    letter-spacing: -0.02em;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 0.95rem;
  }
  dt, dd { padding-block: 0.65rem; border-top: 1px solid var(--line); }
  dt { font-size: 0.95rem; font-weight: 750; }
  .venue { color: var(--c-venue-ink); }
  .mesh { color: var(--c-mesh-ink); }
  .fleet { color: var(--direct); }
  .sharing { color: var(--c-share-ink); }
  strong { color: var(--ink); }

  .details {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2.75fr);
    margin-top: 1.25rem;
    padding-top: 1.35rem;
    border-top: 1px solid var(--line-strong);
  }
  .details h2 { margin-bottom: 0; }
  details { border-bottom: 1px solid var(--line); }
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-block: 0.65rem;
    cursor: pointer;
    list-style: none;
    font-size: 0.9rem;
    font-weight: 700;
  }
  summary::-webkit-details-marker { display: none; }
  summary span::after { content: "+"; color: var(--accent-ink); font-family: var(--mono); }
  details[open] summary span::after { content: "−"; }
  .questions p { max-width: 69ch; padding-bottom: 0.85rem; }

  @media (max-width: 740px) {
    .intro, .concepts, .details { grid-template-columns: 1fr; }
    h1 { max-width: none; }
    .close { top: 0.5rem; margin-top: 0.5rem; margin-bottom: -2.65rem; }
  }
  @media (max-width: 520px) {
    .close { top: .9rem; margin-block: .9rem -3.05rem; }
    .pages {
      display: grid;
      grid-template-columns: 1fr 1.13fr 1.41fr;
      gap: .3rem;
      padding: .65rem 3.15rem .65rem .6rem;
    }
    .pages .btn {
      min-width: 0;
      min-height: 2.65rem;
      justify-content: center;
      padding: .3rem .16rem;
      font-size: calc(.77 * var(--ui-font-unit, 1rem));
      line-height: 1.15;
      text-wrap: balance;
      overflow-wrap: anywhere;
    }
  }
  @media (max-width: 440px) {
    dialog { width: calc(100% - 1rem); }
    .intro { padding-top: 2.9rem; }
    .picker span { padding-inline: 0.4rem; font-size: 0.73rem; }
    .network-map { --inset: 18%; }
    .machine { width: 3.5rem; }
  }
</style>
