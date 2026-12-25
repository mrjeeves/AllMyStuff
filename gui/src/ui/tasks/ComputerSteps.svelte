<script lang="ts">
  import { clipboardWrite, openExternal } from "../../tauri";
  import Icon from "./Icon.svelte";
  import DeviceArt from "../DeviceArt.svelte";

  let { browser }: { browser: boolean } = $props();
  const download = "https://allmystuff.works/download/";
  let feedback = $state("");
  async function useLink(copy: boolean) {
    try {
      if (copy) await clipboardWrite(download);
      else await openExternal(download);
      feedback = copy ? "Link copied" : "";
    } catch {
      feedback = "Type allmystuff.works/download on the new device.";
    }
  }
</script>

<div class="target">
  <span class="art"><DeviceArt art={{icon:"laptop"}} /></span>
  <div><strong>On the new computer</strong><br/>Windows, macOS or Linux</div>
</div>
<ol>
  <li>
    <span class="number" aria-hidden="true">1</span>
    <div>
      <strong>Install and open AllMyStuff</strong>
      <div class="download">
        <button class="url" onclick={() => useLink(false)}><Icon name="download" size={17}/>allmystuff.works/download</button>
        <button class="copy" aria-label="Copy download link" onclick={() => useLink(true)}><Icon name="copy" size={16}/></button>
      </div>
      <span role="status">{feedback}</span>
    </div>
  </li>
  <li>
    <span class="number" aria-hidden="true">2</span>
    <div>
      <div class="caption"><strong>Name the computer</strong><span class="example"><Icon name="edit" size={15} />Studio PC</span></div>
      <p>Choose <b>Join my fleet</b> and enter a name you’ll recognize.</p>
    </div>
  </li>
  <li>
    <span class="number" aria-hidden="true">3</span>
    <div>
      <div class="caption"><strong>Enable claiming</strong><span class="example ready"><i></i>Ready to claim</span></div>
      {#if browser}
        <p>On a trusted local network, choose <b>Make claimable</b>. You can also use a remote ID or review a temporary offer on a shared mesh.</p>
      {:else}
        <p>On the same trusted network, select <b>Make claimable</b> and leave the app open.</p>
      {/if}
    </div>
  </li>
</ol>
<details>
  <summary>Skipped setup? Adding a KVM or browser?</summary>
  <p>On a computer, edit the name in <b>This Device</b>. Open <b>Devices</b> and choose <b>Make claimable</b> on its own card.</p>
  <p>For a KVM, enable claiming in its AllMyStuff controls. For a browser, open <b>allmystuff.works/app</b> and choose <b>Make claimable</b> during setup or in <b>Settings → Fleet</b>. You can also use a remote ID.</p>
</details>

<style>
  .target,.example,.download,button { display:flex; gap:.5em; align-items:center; }
  .target { gap:1em; padding:.75em 1em; border-radius:.9em; font-size:.92em; line-height:1.5; margin:0 0 1em;
    color:var(--ink-soft); background:linear-gradient(105deg,var(--accent-soft),var(--surface-2)); }
  .target strong { font-size:1.15em; }
  .art { width:4.25em; height:3.4em; }
  ol { list-style:none; padding:0; margin:0; }
  li { position:relative; display:flex; gap:.8em; padding-bottom:1em; line-height:1.45; }
  li:not(:last-child)::before { content:""; position:absolute; top:1.8em; left:.85em; bottom:0; border-left:1px solid var(--line-strong); }
  .number { flex:none; display:grid; place-items:center; width:1.85em; height:1.85em; font-size:.92em; font-weight:700; border-radius:50%;
    background:var(--surface-2); border:1px solid var(--line-strong); box-sizing:border-box; }
  strong,b { color:var(--ink); }
  p,details,[role=status] { margin:.18em 0 0; color:var(--ink-soft); font-size:.92em; }
  .caption { display:flex; align-items:center; gap:.35em .8em; flex-wrap:wrap; }
  .example { width:fit-content; font-weight:600; padding:.3em .65em; color:var(--ink-soft);
    border-radius:.5em; font-size:.9em; border:1px solid var(--line); background:var(--bg); }
  .ready { color:var(--ok); background:color-mix(in srgb,var(--ok) 8%,transparent); border-color:transparent; }
  .ready i { background:currentColor; width:.6em; height:.6em; border-radius:50%; }
  button { cursor:pointer; border:0; background:none; font:inherit; padding:.22em 0; color:var(--accent-ink); }
  button:hover,summary:hover { color:var(--ink); }
  .url { font-weight:600; text-align:left; overflow-wrap:anywhere; }
  .download { font-size:.92em; }
  .copy { padding:.45em; border:1px solid var(--line); background:var(--surface-2); color:var(--ink-soft); border-radius:.55em; }
  li > div { min-width:0; }
  @media(max-width:520px) {
    .target { padding:.6em; gap:.6em; }
    .target strong { font-size:1em; }
    .art { width:3em; height:2.8em; }
    .url :global(svg) { display:none; }
    .download { font-size:.86em; }
    .caption { gap:.25em .45em; }
    .example { font-size:.82em; padding:.18em .4em; }
    li { gap:.55em; padding-bottom:.8em; }
  }
  summary { color:var(--ink-soft); cursor:pointer; }
  details p { margin-top:.65em; line-height:1.5; }
</style>
