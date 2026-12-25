<script lang="ts">
  import { isTauri } from "../../tauri";
  import type { Installation } from "../../fleet-apps";
  import type { RoomRoute } from "../../app-room";
  import InviteCode from "./InviteCode.svelte";
  let {record,match,join}: {
    record: Installation; match: (route: RoomRoute) => void; join: (code: string) => void;
  } = $props();
  const recent = $derived.by(() => {
    try {
      const scope = JSON.stringify([record.app.id,record.app.version,record.mode]);
      const last = JSON.parse(sessionStorage.getItem("ams.room.last." + scope) ?? "null");
      const age = Date.now() - last?.at;
      if (age >= 0 && age < 3600000 && /^\d{9}$/.test(last.code)) return last.code as string;
    } catch { /* Optional shortcut. */ }
    return "";
  });
  function scan(text:string) {
    const digits = text.slice(-9);
    if (!/^\d{9}$/.test(digits) || text !== "ams://app/" + record.app.id + "/join/" + digits)
      throw Error("Scan a room invitation for this app.");
    join(digits);
  }
</script>

{#if recent}<button class="btn" onclick={()=>join(recent)}>Reconnect · {recent}</button>{/if}
<InviteCode scan="Scan room QR code" accept={scan}/>
<details>
  <summary>Play on the same network{#if !isTauri()} · Offline QR{/if}</summary>
  <p>Without internet, exchange two codes with someone you trust. Both devices need this app and a direct network connection.</p>
  <div>
    <button class="btn" onclick={()=>match("qr-host")}>Create offline QR</button>
    <button class="btn" onclick={()=>match("qr-join")}>Join offline</button>
  </div>
  {#if !record.app.signal}
    <p>Same Wi-Fi uses Cloudflare STUN and online relays to find players with a shared internet address. They may be farther away. Both players approve.</p>
    <button class="btn" onclick={()=>match("wifi")}>Find on same Wi-Fi</button>
  {/if}
</details>
<style>
  details {flex-basis:100%;text-align:left;font-size:.9rem;margin-top:.35rem}
  summary {cursor:pointer;font-weight:600}
  p {color:var(--ink-soft);margin:.6rem 0;line-height:1.4}
  div {display:flex;gap:.45rem;flex-wrap:wrap}
</style>
