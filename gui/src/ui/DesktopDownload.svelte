<script module lang="ts">
  import { pages, type Page } from "../task-navigation";

  type OfferPage = Exclude<Page, "files" | "device" | "networking" | "devices">;
  // Fractions of the screenshot occupied by navigation above and left of the workspace.
  type Offer = { image: string; left: number; top: number; title: string; highlight: string; detail: string };

  // Use the same desktop screenshots as the website’s full-size feature guides.
  const offers = {
    home: null,
    apps: null,
    library: null,
    browser: null,
    settings: null,
    agents: null,
    security: null,
    userApp: null,
    remote: {
      image: "remote-control", left: 0.16, top: 0.092,
      title: "Reach this computer",
      highlight: "from anywhere.",
      detail: "Set up Always On here so you can control this computer from another device while it’s awake and online.",
    },
    sites: {
      image: "sites", left: 0.16, top: 0.089,
      title: "Bring services",
      highlight: "to localhost.",
      detail: "Map a remote database to a local port for your desktop apps, or host a service for your fleet.",
    },
    sharing: {
      image: "sharing", left: 0.16, top: 0.077,
      title: "Share more",
      highlight: "than files.",
      detail: "Choose who can view your screen, control this computer, or open a terminal. Revoke access at any time.",
    },
    rooms: {
      image: "rooms", left: 0.203, top: 0.13,
      title: "Turn chat",
      highlight: "into a call.",
      detail: "Share your screen, camera and audio in a call. Offer files for others to download while you’re there.",
    },
    support: {
      image: "support", left: 0.16, top: 0.097,
      title: "Get",
      highlight: "hands‑on support.",
      detail: "With your approval, a technician can use your keyboard and mouse and run system checks in Toolbox.",
    },
    terminal: {
      image: "terminal", left: 0.195, top: 0.095,
      title: "Open a shell",
      highlight: "on this computer.",
      detail: "Run commands here from another authorized device. Connect through AllMyStuff or use amst from the command line.",
    },
    performance: {
      image: "performance", left: 0.16, top: 0.143,
      title: "Monitor",
      highlight: "your whole computer.",
      detail: "Compare AllMyStuff’s CPU, GPU, and memory use with system totals. Check temperatures on supported hardware.",
    },
  } satisfies Record<OfferPage, Offer | null>;

  const dismissalKey = "allmystuff.desktopDownload.dismissed";
  // Keep the choice across workspace remounts even when storage is blocked.
  let dismissedInMemory = false;

  function readDismissed() {
    if (dismissedInMemory) return true;
    try { return localStorage.getItem(dismissalKey) === "1"; }
    catch { return false; }
  }
</script>

<script lang="ts">
  import Icon from "./tasks/Icon.svelte";
  import { isMobile } from "../tauri";
  import devices from "./desktop-devices.svg?inline";

  let { href, page }: { href: string; page: OfferPage } = $props();
  const offer = $derived(offers[page]);
  let failedImage = $state("");
  const screenshot = $derived(offer && offer.image !== failedImage
    ? `assets/features/workspaces/${offer.image}.webp` : "");
  let preview = $state<HTMLDialogElement>();
  let dismissed = $state(readDismissed());
  const keepButton = $derived(["home", "remote", "sites", "support", "performance"].includes(page));

  function dismiss() {
    dismissed = true;
    try { localStorage.setItem(dismissalKey, "1"); }
    catch { dismissedInMemory = true; }
  }

  function syncDismissal(event: StorageEvent) {
    if (event.key === dismissalKey || event.key === null) dismissed = readDismissed();
  }
</script>

<svelte:window onstorage={syncDismissal} onpageshow={() => dismissed = readDismissed()} />

{#snippet installLink(compact: boolean)}
  <a class="btn" class:primary={!compact} class:small={compact} {href} target="_blank" rel="noopener noreferrer" aria-label="Get desktop app (opens in a new tab)">
    <Icon name="download" size={compact ? 15 : 18} />
    {compact ? "Get Desktop App" : "Get desktop app"}
  </a>
{/snippet}

{#if !dismissed && page === "sharing" && isMobile()}
  <div class="compact">{@render installLink(true)}</div>
{:else if !dismissed}
  <section aria-labelledby="desktop-download-title">
    <div class="download" class:featured={!!screenshot}>
      <button type="button" class="dismiss" onclick={dismiss}
        aria-label="Dismiss desktop app card on all tabs" title="Dismiss desktop app card on all tabs">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"
          stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>
      </button>
      {#if offer && screenshot}
        {#key screenshot}
          <button class="preview" type="button" aria-haspopup="dialog"
            aria-label="Enlarge {pages[page]} desktop screenshot" onclick={() => preview?.showModal()}>
            <span class="window-bar" aria-hidden="true">
              <span class="lights"></span>
              Enlarge
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9.5 2H14v4.5M14 2 9 7M2 9.5V14h4.5M2 14l5-5"/>
              </svg>
            </span>
            <span class="workspace">
              <img src={screenshot} alt="" loading="lazy" decoding="async"
                style:width={`${100 / (1 - offer.left)}%`} style:transform={`translateY(-${100 * offer.top}%)`}
                onerror={() => failedImage = offer.image} />
            </span>
          </button>
          <dialog bind:this={preview} aria-label="{pages[page]} desktop preview"
            onclick={(event) => { if (event.target === preview) preview?.close(); }}>
            <div class="caption">
              {pages[page]} · AllMyStuff for desktop
              <button type="button" class="btn" onclick={() => preview?.close()}>Close</button>
            </div>
            <img src={screenshot} loading="lazy" alt="{pages[page]} in the AllMyStuff desktop app" />
          </dialog>
        {/key}
      {:else}
        <img class="devices" src={devices} alt="" width="540" height="166" />
      {/if}
      <div class="copy">
        <div class="product">AllMyStuff for desktop</div>
        {#if offer}
          <h2 id="desktop-download-title">{offer.title} <span>{offer.highlight}</span></h2>
          <p>{offer.detail}</p>
        {:else}
          <h2 id="desktop-download-title">Close the tab. <span>Stay connected.</span></h2>
          <ul>
            <li>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M12 2v10M6 5.4a9 9 0 1 0 12 0"/>
              </svg>Always On
            </li>
            <li><Icon name="Drives" />Map drives</li>
            <li><Icon name="sites" />Host services</li>
          </ul>
        {/if}
      </div>
      <div class="install">
        {@render installLink(false)}
        <small>Windows · macOS · Linux</small>
      </div>
    </div>
  </section>
{:else if keepButton}
  <div class="compact">{@render installLink(true)}</div>
{/if}

<style>
  section, .compact { margin-top:1.25em; }
  .compact { display:flex; justify-content:center; }
  .compact a { padding:.52em 1em; text-decoration:none; }
  .compact :global(svg) { color:var(--accent-ink); }
  .compact a:hover { border-color:var(--accent-ink); }
  .dismiss {
    position:absolute; top:.6em; right:.6em;
    display:grid; place-items:center; width:32px; height:32px;
    border-radius:50%; border:1px solid #d4b6fd45; background:#141126cc; color:#e4def2;
  }
  .dismiss:hover { background:#45315b; color:white; border-color:#d4b6fd; }
  section {
    container-type:inline-size;
    border:1px solid transparent;
    border-radius:1.1em;
    background:linear-gradient(106deg,#211731,#151326 47%,#1e1533) padding-box,
      linear-gradient(115deg,#824485,#453358 48%,#8256ad) border-box;
    overflow:hidden;
  }
  .download {
    position:relative;
    isolation:isolate;
    overflow:clip;
    display:grid;
    grid-template-columns:minmax(0,1fr) 39%;
    align-items:center;
    gap:0 1.6em;
    padding:.45em 4.5cqw .65em;
    background:radial-gradient(ellipse 34% 100% at 79% 80%,#793acc6b,transparent),
      radial-gradient(ellipse 42% 130% at 2% 116%,#dc297724,transparent);
  }
  .download::before {
    content:"";
    position:absolute;
    inset:0;
    z-index:-1;
    background:radial-gradient(#d9acff47 .9px, transparent 1.2px) 0 0 / 16px 16px;
    mask-image:linear-gradient(90deg,transparent 48%,black);
  }
  .devices {
    position:relative;
    grid-area:1/2/3/3;
    justify-self:center;
    /* The two screens occupy 320 of the art's 540 units. Let the trails bleed past this column. */
    width:min(168.75%,46em);
    height:auto;
    z-index:-1;
    mask-image:linear-gradient(90deg,transparent,#000 20%,#000 91%,transparent);
  }
  .download.featured {
    grid-template-columns:minmax(0,1fr) 49%;
    padding:0 max(4.5cqw,3.5em) 0 4.5cqw;
    background:radial-gradient(ellipse 42% 115% at 81% 72%,#813ddd91,transparent),
      radial-gradient(ellipse 36% 100% at 62% 110%,#f540972e,transparent),
      radial-gradient(ellipse 42% 130% at 2% 116%,#dc297724,transparent);
  }
  .featured .copy { padding-top:1.65em; }
  .featured .install { padding-bottom:1.65em; }
  .preview {
    grid-area:1/2/3/3;
    align-self:end;
    justify-self:center;
    width:min(100%,40em);
    margin-top:1.6em;
    padding:0;
    overflow:hidden;
    color:#eae1ff;
    background:linear-gradient(111deg,#3f2c4f,#221d36) padding-box,
      linear-gradient(115deg,#ffa4d7,#b7a0ff 60%,#9770d7) border-box;
    border:1px solid transparent;
    border-bottom:0;
    border-radius:.9em .9em 0 0;
    font-size:inherit;
    box-shadow:0 12px 42px #040110a3, 0 0 32px #b957fa26;
    cursor:zoom-in;
  }
  .window-bar {
    display:flex; align-items:center; justify-content:flex-end; gap:.55em;
    padding:0 1.05em;
    height:2.35em;
    font-size:.86em;
    font-weight:600;
  }
  .lights {
    width:.6em; height:.6em; margin-right:auto;
    border-radius:50%; background:#ff7dbf; box-shadow:1.05em 0 #c296fa, 2.1em 0 #8dbbff;
  }
  .preview:is(:hover,:focus-visible) .window-bar { background:#b37cfa21; color:white; }
  .workspace { display:block; position:relative; overflow:hidden; aspect-ratio:2.1; }
  .workspace img { position:absolute; right:0; top:0; height:auto; max-width:none; }
  dialog {
    margin:auto; padding:0; border:1px solid #9367ad; border-radius:1em;
    background:#191527; color:#faf6ff; box-shadow:0 16px 80px #0009;
    max-width:96vw; max-height:96dvh;
  }
  dialog::backdrop { background:#03020cce; }
  .caption { display:flex; align-items:center; justify-content:space-between; gap:1em; padding:.6em 1em; font-weight:650; }
  dialog img { display:block; max-width:95vw; max-height:calc(96dvh - 4.5em); margin:auto; }
  .copy { align-self:end; padding-top:1.15em; }
  .copy p { margin:0; max-width:62ch; line-height:1.5; color:#e4def2; text-wrap:balance; }
  .product {
    color:#d4b6fd; font-size:.82em; font-weight:700;
    letter-spacing:.095em; text-transform:uppercase;
  }
  #desktop-download-title {
    margin:.25em 0 .49em;
    font-size:clamp(1.7em,2.88cqw,2.5em);
    font-weight:750;
    color:#faf6ff;
    letter-spacing:-.04em;
    line-height:1.14;
    text-wrap:balance;
  }
  h2 span { color:#ff82c5; }
  @supports (background-clip:text) {
    h2 span {
      background:linear-gradient(110deg,#ffa3db,#ff68b6 65%,#ffa2bb);
      background-clip:text; color:transparent;
    }
  }
  ul, li { display:flex; align-items:center; }
  ul { list-style:none; gap:.75em 1.48em; flex-wrap:wrap; margin:0; padding:0; }
  li { gap:.5em; color:#e4def2; }
  li :global(svg) { color:#6de6c0; }
  li:nth-child(2) :global(svg) { color:#bd9cfb; }
  li:nth-child(3) :global(svg) { color:#80c8ff; }
  .install { display:flex; align-items:center; align-self:start; flex-wrap:wrap; gap:.8em 1.25em; padding:1.35em 0 1em; }
  .install a {
    text-decoration:none; gap:.57em; font-size:1.04em;
    padding:.75em 1.45em; font-weight:650;
  }
  a:focus-visible, button:focus-visible { outline:2px solid white; outline-offset:4px; }
  small { font-size:.9em; color:#d3c7e1; }
  @media (forced-colors:active) {
    h2 span { color:CanvasText; }
  }
  @container (max-width: 62em) {
    .workspace { aspect-ratio:1.74; }
  }
  @container (45em < width <= 62em) {
    .download.featured { padding-inline:3.5cqw; }
    .featured .copy { padding-top:1.35em; }
    .featured .install { padding:1.1em 0 1.35em; gap:.6em 1em; }
    .preview { margin-top:3.3em; }
  }
  @container (max-width: 54em) {
    .download { grid-template-columns:minmax(0,1fr) 35%; gap:0 1em; }
    ul { gap:.6em 1em; font-size:.95em; }
    .install { gap:.8em; }
    .install a { padding:.72em 1.1em; font-size:1em; }
  }
  @container (max-width: 45em) {
    .download {
      grid-template-columns:1fr; justify-items:center; text-align:center; padding:.7em 1em 1.5em;
      background:radial-gradient(ellipse 72% 46% at 50% 18%,#8f40e05e,transparent);
    }
    .download::before { mask-image:linear-gradient(black,transparent 48%); }
    .devices { grid-area:1/1; width:min(115%,29em); }
    .download.featured {
      grid-template-columns:minmax(0,1fr);
      padding:0 1em;
      background:radial-gradient(ellipse 90% 55% at 50% 100%,#8f40e084,transparent);
    }
    .featured::before { mask-image:linear-gradient(transparent 42%,black); }
    .featured .copy { padding-top:2em; }
    .featured .install { padding-bottom:0; }
    .featured .product { padding:0 2.25em; }
    .preview { grid-area:3/1; margin-top:1.45em; }
    .copy { padding-top:1em; }
    #desktop-download-title { font-size:1.85em; }
    ul, .install { justify-content:center; }
    .install { padding-bottom:0; }
  }
  @container (max-width: 30em) {
    h2:has(+ ul) span { display:block; }
    ul { display:grid; grid-template-columns:auto auto auto; justify-content:space-evenly; align-items:start; gap:.5em; font-size:.86em; }
    li { flex-direction:column; text-wrap:balance; }
    .install { display:grid; justify-items:center; gap:.65em; }
    .install a { padding:.8em 1.55em; }
  }
</style>
