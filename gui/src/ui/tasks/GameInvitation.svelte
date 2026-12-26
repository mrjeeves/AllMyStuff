<script lang="ts">
  import Icon from "./Icon.svelte";
  import AppIcon from "./AppIcon.svelte";
  let {
    name, room, icon = "game:lagoon", sender, outgoing = false, join,
    checking = false, disabled = false, notice, review, decline,
  }: {
    name: string; room: string; icon?: string; sender?: string; outgoing?: boolean;
    join?: () => void; decline?: () => void; checking?: boolean; disabled?: boolean; notice?: string;
    review?: "install" | "update" | "check";
  } = $props();
</script>

<section class="game-invite" aria-label="Game invitation">
  <div class="eyebrow"><Icon name="users" size={18}/>Game invite</div>
  <div class="game">
    <AppIcon id={icon} size={46}/>
    <div>
      <strong>{name}</strong>
      <span>{outgoing ? "You sent an invite" : sender ? sender + " invited you to play" : "You’re invited to play"}</span>
    </div>
  </div>
  {#if notice}
    <small>{notice}</small>
  {:else}
    <div class="actions">
      {#if decline}
        <button class="btn small" disabled={disabled || checking} onclick={decline}>Decline</button>
      {:else}
        <span class="room">Room {room.slice(0,3)} {room.slice(3,6)} {room.slice(6)}</span>
      {/if}
      {#if join}
        <button class="btn primary small" disabled={disabled || checking} onclick={join}>
          {checking ? "Checking…" : "Join game"}<Icon name="next" size={15}/>
        </button>
      {:else}
        <span class="btn primary small" aria-hidden="true">Join game<Icon name="next" size={15}/></span>
      {/if}
    </div>
    {#if review === "install"}<small>You’ll review the game before installing it.</small>
    {:else if review === "update"}<small>You’ll review the update before joining.</small>
    {:else if review === "check"}<small>AMS will check the included game first.</small>{/if}
  {/if}
</section>

<style>
  .game-invite {
    display:grid; gap:.75rem; width:19rem; max-width:100%; box-sizing:border-box;
    padding:.9rem; border-radius:1.1rem; white-space:normal; overflow-wrap:anywhere; text-align:left;
    color:var(--ink); background:linear-gradient(125deg,#28d9c624,transparent 80%),var(--surface);
    border:1px solid color-mix(in srgb,#28d9c6 35%, var(--line));
  }
  .eyebrow,.game,.actions {display:flex;align-items:center;gap:.45rem;min-width:0}
  .eyebrow {font-size:.74rem;font-weight:750;text-transform:uppercase;letter-spacing:.08em;color:#78ebd9}
  .game {gap:.8rem}
  .game div {min-width:0;line-height:1.3}
  .game strong {display:block;font-size:1.08rem}
  .game span,small,.room {font-size:.82rem;color:var(--ink-soft);line-height:1.4}
  .actions {flex-wrap:wrap;justify-content:space-between;border-top:1px solid var(--line);padding-top:.72rem}
  .room {font-variant-numeric:tabular-nums}
  .btn {min-height:40px;justify-content:center;gap:.4rem}
</style>
