<script lang="ts">
  import { isSamsungInternet } from "../browser/browser-notifications";

  let { installed, needsPermission, linked }: {
    installed: boolean; needsPermission: boolean; linked: boolean;
  } = $props();
  const samsung = isSamsungInternet();
  const android = /Android/i.test(navigator.userAgent);
  // Never forward a claim ID, invite, or the current browser's identity.
  const canOpenChrome = samsung && location.origin === "https://allmystuff.works";
</script>

{#if android && (needsPermission || samsung)}
  <aside>
    {#if needsPermission}
      <strong>No permission prompt?</strong>
      {#if installed}
        Open Android Settings → Apps → AllMyStuff → Notifications and turn on
        <b>Allow notifications</b>. If AllMyStuff isn’t listed, check your browser’s site permissions.
      {:else}
        Allow notifications for this site in your browser’s site settings.
      {/if}
      Return here to finish connecting.
    {/if}
    {#if samsung}
      <strong>Using Samsung Internet</strong>
      Home Screen alerts can fail in Samsung Internet. For Chat alerts, open
      <b>allmystuff.works/app/</b> in Chrome and install it there.
      {#if linked}
        Chrome needs its own link to your PC. Keep this device linked until the new one works.
      {/if}
      {#if canOpenChrome}
        <a class="btn small" class:primary={!linked} href="intent://allmystuff.works/app/#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>
      {/if}
    {/if}
  </aside>
{/if}

<style>
  aside { padding:.8em 1em; margin:.7em 0; color:var(--ink-soft); line-height:1.45; font-size:.93em;
    background:var(--surface-2); border-radius:var(--r-sm); overflow-wrap:anywhere; }
  strong { display:block; color:var(--ink); margin-bottom:.2em; }
  strong:not(:first-child) { margin-top:.7em; }
  a { display:flex; width:fit-content; margin:.6em auto 0; }
</style>
