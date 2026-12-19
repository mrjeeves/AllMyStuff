<script lang="ts">
  let { mobile, justInstalled = false }: { mobile: boolean; justInstalled?: boolean } = $props();
</script>

<!-- Match the launcher icon the user needs to find after installation. -->
<div class="launcher" aria-hidden="true">
  <svg viewBox="0 0 256 256">
    <rect width="256" height="256" rx="56" fill="#f11ea1"/>
    <path d="M128 74 77 165 181 160Z" stroke="white" stroke-width="13" fill="none"/>
    <g fill="white">
      <circle cx="128" cy="72" r="27"/><circle cx="76" cy="166" r="22"/><circle cx="182" cy="160" r="22"/>
    </g>
  </svg>
  <b>{justInstalled ? "✓" : "+"}</b>
</div>
<h2>{justInstalled ? "Open AllMyStuff" : "Install AllMyStuff"}</h2>
<p>{mobile ? "Tap the new icon on your Home Screen." : "Open the installed app."} Name this device, then link it to your PC.</p>
<p>An online PC can send Chat alerts and call invites even when the app is closed.</p>

<style>
  h2 { margin:0; font-size:1.5em; line-height:1.2; }
  p { margin:.6em 0; color:var(--ink-soft); line-height:1.5; }
  .launcher { width:4em; position:relative; margin:0 auto 1.1em; }
  svg { display:block; filter:drop-shadow(0 .5em 1.3em var(--accent-soft)); }
  b { position:absolute; right:-.35em; bottom:-.26em; display:grid; place-items:center; border-radius:50%;
    width:1.35em; height:1.35em; font-size:1.12em; line-height:1; color:var(--surface); background:var(--ok);
    border:3px solid var(--surface); }
</style>
