<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";
  import AppInvitation from "./AppInvitation.svelte";
  import GameInvitation from "./GameInvitation.svelte";
  import { app } from "../../store.svelte";
  import { appIcon, invitedGameRoom, sharePackage, chatInvitation, maxPackage, type Invitation, type Installation } from "../../fleet-apps";
  import { prepareAppMessage, type AppMessage } from "../../app-parcel";
  import { planAppShare, deliverAppMessage, appRecipients, privateAudience } from "../../app-sharing";
  import { sharingManagement } from "../../sharing-management.svelte";
  import Icon from "./Icon.svelte";
  let {
    message,
    record,
    invitation,
    thread = "",
    sent,
    modes, extras, cancel, back,
    busy = $bindable(false),
  }: {
    message: string;
    record?: Installation;
    invitation?: Invitation;
    thread?: string;
    sent?: () => void;
    modes?: Snippet;
    extras?: Snippet;
    cancel?: () => void;
    back?: () => void;
    busy?: boolean;
  } = $props();
  let choice = $state(""),
    error = $state(""),
    approval = $state("");
  let alive = true;
  onDestroy(() => {
    alive = false;
  });
  const rows = $derived(appRecipients());
  const privateApp = $derived(!!record && record.app.visibility !== "public");
  const favorites = $derived(rows.filter(t => t.key !== "own" && t.kind === "fleet" &&
    (!privateApp || privateAudience(t))).slice(0,4));
  const quickPick = $derived(!!modes && favorites.length > 0);
  function pick(key: string) {
    choice = key;
    approval = error = "";
  }
  const forwarding = $derived(record?.source === "hosted" || record?.source === "client");
  const recipient = $derived(rows.find((t) => t.key === (thread || choice)));
  const audience = $derived(privateApp && recipient ? privateAudience(recipient) : undefined);
  const original = $derived(invitation && JSON.stringify({ ...invitation, audience }));
  const gameRoom = $derived(invitation && invitedGameRoom(invitation.app, invitation.link));
  const shrink = $derived(invitation && original &&
    (!!invitation.app.page?.bundle || new TextEncoder().encode(original).length > maxPackage));
  let prepared = $state.raw<{ source: string; error?: string } & Partial<AppMessage>>();
  $effect(() => {
    if (!original || !invitation || !shrink || (privateApp && !audience)) return;
    const source = original, to = audience;
    let cancelled = false;
    void prepareAppMessage($state.snapshot(invitation), to)
      .then(card => {
        if (!cancelled) prepared = { source, ...card };
      })
      .catch(e => {
        if (!cancelled) prepared = { source, error: String(e) };
      });
    return () => { cancelled = true; };
  });
  const outbound = $derived.by<Partial<AppMessage> & { error?: string }>(() => {
    if (!invitation) return record ? {} : { text: message };
    if (privateApp && !audience) return {};
    if (shrink) return prepared?.source === original ? prepared ?? {} : {};
    try {
      return { text: chatInvitation(invitation, audience) };
    } catch (e) {
      return { error: String(e) };
    }
  });
  const management = sharingManagement(() => !!recipient && !!(invitation?.binding || invitation?.folder || invitation?.attachments), true);
  const review = $derived.by(() => {
    if (
      forwarding ||
      !outbound.text ||
      !record ||
      !invitation ||
      !recipient ||
      recipient.key === "own" ||
      !(invitation.binding || invitation.folder || invitation.attachments)
    )
      return;
    try {
      if (management.checking()) return {reason:"Checking external management…"};
      const plan = planAppShare(record, invitation.type, recipient, management());
      return { plan, stamp: JSON.stringify([outbound.text, record.instance, plan]) };
    } catch (e) {
      return { reason: e instanceof Error ? e.message : String(e) };
    }
  });
  const grant = $derived(!!approval && approval === review?.stamp);
  $effect(() => {
    if (approval && !grant) approval = "";
  });
  async function send() {
    if (!recipient || busy || !outbound.text) return;
    const row = recipient,
      text = outbound.text,
      source = original,
      instance = record?.instance;
    const plan = grant ? review?.plan : undefined;
    const valid = () =>
      alive &&
      text === outbound.text &&
      row.key === recipient?.key &&
      instance === record?.instance &&
      (!invitation ||
        (record &&
          source === JSON.stringify({ ...sharePackage(record, invitation.type), link: invitation.link, audience })));
    busy = true;
    error = "";
    try {
      const delivered = await deliverAppMessage(row, text, () => !!valid(), plan, () => review?.plan, outbound.file);
      if (!thread || gameRoom) app.toast("ok", (gameRoom ? "Game invite sent to " : "Sent to ") + row.title);
      sent?.();
      // Navigating away would close the room we just invited them to.
      if (!invitation?.app.page || !invitation.link) app.openTask("rooms", undefined, delivered || row.key);
    } catch (e) {
      error =
        (plan ? "Send incomplete. Access may already be saved. Check Sharing before retrying. " : "") +
        (e instanceof Error ? e.message : String(e));
      if (!alive) app.toast("warn", error);
    } finally {
      approval = "";
      busy = false;
    }
  }
</script>

<div class="send-app" class:composer={!!modes}>
  <fieldset disabled={busy}>
    {#if thread}
      <strong>To {recipient?.title ?? "Chat unavailable"}</strong>
    {:else}
      <div class:quick={quickPick}>
        <strong class="recipient"><Icon name="rooms" size={17} />Share with</strong>
        <select aria-label="Choose a chat" value={choice} onchange={e => pick(e.currentTarget.value)}>
          <option value="">{quickPick ? "All chats…" : "Choose a chat"}</option>
          {#each rows as row}
            <option value={row.key}>{row.title}{row.hint ? " · " + row.hint : ""}</option>
          {/each}
        </select>
      </div>
      {#if quickPick}
        <div class="favorites">
          {#each favorites as row, i (row.key)}
            <button aria-pressed={choice === row.key} title={[row.title, row.hint].filter(Boolean).join(" · ")}
              onclick={() => pick(row.key)}>
              <span style:--hue={[257,330,192,24][i]}>{Array.from(row.title)[0]?.toUpperCase()}</span>
              <b>{row.title}</b>
            </button>
          {/each}
        </div>
      {/if}
      {#if modes && !favorites.length}
        <button class="review-link" onclick={e => {
          e.currentTarget.closest("dialog")?.close();
          app.openTask("sharing");
        }}>Connect a fleet in Sharing ↗</button>
      {/if}
    {/if}
    {@render modes?.()}
    {#if gameRoom && shrink && (!privateApp || audience) && !outbound.error}
      <small>{outbound.file?.blob ? "Game included · " + Math.ceil(outbound.file.blob.size / 1024) + " KiB" : "Preparing invite…"}</small>
    {:else if shrink && (!privateApp || audience) && !outbound.error}
      <small>{outbound.file?.blob ? "Includes the app and icon · " + Math.ceil(outbound.file.blob.size / 1024) + " KiB. Saved progress is excluded." : outbound.text ? "Chat includes a compact copy of the artwork." : "Preparing app…"}</small>
    {/if}
  {#if privateApp && !audience}
    <small
      >{recipient
        ? "Private apps need a verified fleet chat. Select one fleet instead of a group."
        : "Choose one fleet. They won’t be able to forward this app."}</small
    >
  {:else if outbound.error}<small role="alert">{outbound.error}</small>
  {:else if forwarding}<small
      >Public app · This passes on the original invitation. Only the host can grant access.</small
    >
  {:else if review?.plan?.managed}
    {@const plan = review.plan}
    <div class="scopes">
      <strong>{plan.fleet} manages this fleet</strong>
      <small>Their {plan.managed === "owners" ? "owners" : "owners and managers"} have access through external management. Sending adds no shares.</small>
      <button class="btn small" onclick={e=>{
        e.currentTarget.closest("dialog")?.close();
        app.reviewShare({peer:plan.receiver,direction:"out"});
      }}>Review management in Sharing ↗</button>
    </div>
  {:else if review?.plan}
    {@const plan = review.plan}
    {@const commonHost =
      plan.scopes.length > 1 && plan.scopes.every((s) => s.host === plan.scopes[0].host)
        ? plan.scopes[0].host
        : undefined}
    <div class="scopes">
      <strong>Access for {plan.fleet}{#if commonHost} · {commonHost}{/if}</strong>
      {#each plan.scopes as scope}
        <div class="scope">
          <div>
            <button class="review-link" disabled={busy} title="Review in Sharing" aria-label={"Review " + scope.label + " in Sharing"}
              onclick={e => {
                e.currentTarget.closest("dialog")?.close();
                app.reviewShare({peer:plan.receiver,source:scope.source,direction:"out",choice:scope.choice});
              }}>{scope.label} ↗</button>{#if !commonHost}<small>{scope.host}</small>{/if}
          </div>
          <small class:accent={scope.existing || grant}
            >{scope.existing ? "Already shared" : grant ? "Will share" : "Not shared"}</small
          >
        </div>
      {/each}
      {#if plan.changes.length}
        <label
          ><input
            type="checkbox"
            disabled={busy}
            checked={grant}
            onchange={(e) => (approval = e.currentTarget.checked ? (review?.stamp ?? "") : "")}
          />Give {plan.fleet} access</label
        >
        <small
          >{grant
            ? "Their whole fleet gets the full services and folders, even outside this link. Revoke access in Sharing."
            : "Turn on to share the full services and folders with their entire fleet."}</small
        >
      {:else}
        <small>Sending won’t change access. Manage it in Sharing.</small>
      {/if}
    </div>
  {:else if review?.reason}
    <small>{review.reason} Only the invitation will be sent.</small>
  {:else if invitation && (invitation.binding || invitation.folder || invitation.attachments) && !recipient}
    <small>Choose a chat to see which services and folders they need.</small>
  {/if}
  </fieldset>
  {#if modes}
    <aside>
      <strong class="recipient"><Icon name="eye" size={17}/>{recipient ? "What " + recipient.title + " sees" : "Invitation preview"}</strong>
      {#if invitation && gameRoom}
        <GameInvitation name={invitation.app.name} icon={appIcon(invitation.app)} room={gameRoom}/>
        <small>Players who need the game can install it from the invite.</small>
      {:else if invitation}
        <AppInvitation entry={invitation} type={invitation.type}>
          <span class="btn small" aria-hidden="true">Review app</span>
        </AppInvitation>
        <small>{invitation.type === "copy" ? (invitation.app.client?.url
          ? "They can add this site to Home and sign in with their own account."
          : "They set up their copy. This won’t grant access to your devices.") :
          grant ? "You can revoke access later in Sharing." :
          forwarding || review?.reason || review?.plan?.changes.length ? "They may need to request access before they can use this app." :
          "They can open the app and finish setup on their device."}</small>
      {/if}
      <fieldset disabled={busy}>{@render extras?.()}</fieldset>
    </aside>
  {/if}
  <footer>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if back}<button class="review-link" disabled={busy} onclick={back}>← All apps</button>{/if}
    {#if cancel}<button class="btn cancel" disabled={busy} onclick={cancel}>Cancel</button>{/if}
    <button class="btn primary" disabled={busy || !recipient || !outbound.text} onclick={send}
      ><Icon name={gameRoom ? "game" : "rooms"} size={16} />{busy
        ? "Sending…"
        : gameRoom ? "Send game invite" : grant
          ? "Grant & send"
          : review?.plan?.changes.length || review?.reason
            ? "Send invitation only"
            : invitation?.type === "copy" && !invitation.app.client?.url ? "Send copy" : "Send to Chat"}</button
    >
  </footer>
</div>

<style>
  .review-link { color:var(--accent-ink);text-align:left;padding:0;border:0;background:none;font:inherit;cursor:pointer }
  .review-link:hover { text-decoration:underline }
  .send-app { display:grid; gap:.8rem; margin:.9em 0; min-width:0; overflow-wrap:anywhere; }
  .composer { grid-template-columns:minmax(0,1.17fr) minmax(0,1fr); gap:0; margin:0; }
  fieldset { min-width:0; margin:0; border:0; padding:0; }
  .composer > fieldset, aside { min-width:0; padding:1.2rem 1.35rem; }
  aside { display:flex; flex-direction:column; gap:1em; background:var(--bg); border-left:1px solid var(--line); }
  .quick { display:flex; align-items:center; gap:1em; justify-content:space-between; }
  .quick select { margin:0; width:auto; max-width:55%; padding:.38em; font-size:.88em; }
  .favorites { display:flex; margin:.6em 0; gap:.4rem; }
  .favorites button { width:25%; min-width:0; padding:.35em 0; border:0; background:none; color:inherit; cursor:pointer; font:inherit; }
  .favorites span { position:relative; display:grid; place-items:center; width:2.55rem; height:2.55rem; margin:0 auto .6em;
    border-radius:50%; color:white; font-weight:750;
    background:linear-gradient(135deg,hsl(var(--hue) 78% 64%),hsl(var(--hue) 70% 39%)); }
  .favorites b { display:block; font-size:.8em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .favorites button:is(:hover,[aria-pressed=true]) { color:var(--accent-ink); }
  .favorites button[aria-pressed=true] span { outline:2px solid var(--accent); outline-offset:2px; }
  .favorites button[aria-pressed=true] span::after { content:"✓"; position:absolute; bottom:-.25em; right:-.2em;
    background:var(--accent); border-radius:50%; font-size:.78em; width:1.4em; line-height:1.4em; }
  fieldset > small, fieldset > .review-link { margin-top:.65em; }
  select, .scopes {
    min-width:0; width:100%; box-sizing:border-box; margin-top:.65em;
    padding:.7em; background:var(--bg); border:1px solid var(--line-strong); color:var(--ink); border-radius:.75em; font:inherit;
  }
  .scopes { display:grid; gap:.44em; font-size:.92em; }
  .scope,
  label {
    display: flex;
    align-items: center;
    gap: 0.65em;
    border-top: 1px solid var(--line);
    padding-top: 0.44em;
  }
  .scope {
    justify-content: space-between;
  }
  .scope > small {
    flex: none;
    max-width: 40%;
    text-align: right;
  }
  .recipient {
    display: flex;
    gap: 0.45em;
    align-items: center;
    flex: 0 0 auto;
  }
  footer { display:flex; align-items:center; flex-wrap:wrap; gap:.65em; grid-column:1/-1; }
  .composer footer { position:sticky; bottom:0; z-index:2; padding:.75rem 1.3rem;
    border-top:1px solid var(--line); background:var(--surface); }
  footer .cancel { margin-left:auto; }
  footer p { flex-basis:100%; color:var(--warn); }
  footer .primary { justify-content:center; min-height:2.6rem; }
  .send-app:not(.composer) .primary { width:100%; }
  small {
    display: block;
    color: var(--ink-soft);
    line-height: 1.4;
  }
  .accent {
    color: var(--accent-ink);
  }
  label {
    cursor: pointer;
    font-weight: 600;
  }
  input {
    appearance:none; position:relative; width:2.5em; height:1.45em; border-radius:2em;
    background:var(--ink-soft); margin:0 0 0 auto; order:1; flex:none; cursor:pointer;
  }
  input:checked { background:var(--accent); }
  input::before { content:""; position:absolute; width:1.05em; height:1.05em; background:white;
    left:.2em; top:.2em; border-radius:50%; }
  input:checked::before { left:1.25em; }
  @media (forced-colors:active) {
    input { appearance:auto; }
    input::before { display:none; }
  }
  @media (max-height:820px) {
    .composer > fieldset, aside { padding:.85rem 1.1rem; }
    .favorites span { width:2.15rem; height:2.15rem; }
  }
  @media (max-width: 730px) {
    .composer { grid-template-columns:minmax(0,1fr); }
    .composer > fieldset, aside { padding:.95rem; }
    aside { border-left:none; border-top:1px solid var(--line); gap:.7em; }
    .composer footer { padding:.7rem; }
    .composer footer .primary { flex:1 1 11em; }
    .composer footer .cancel { display:none; }
    .favorites span { width:2rem; height:2rem; }
  }
  p {
    margin: 0;
  }
</style>
