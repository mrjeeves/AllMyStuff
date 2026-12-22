<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { address } from "../../chat";
  import { isTauri } from "../../tauri";
  import { sharePackage, chatInvitation, artworkSize, maxPackage, type Invitation, type Installation } from "../../fleet-apps";
  import { compactInvitation } from "../../app-icon-file";
  import { planAppShare, grantAppShare, privateAudience } from "../../app-sharing";
  import Icon from "./Icon.svelte";
  let {
    message,
    record,
    invitation,
    thread = "",
    sent,
    busy = $bindable(false),
  }: {
    message: string;
    record?: Installation;
    invitation?: Invitation;
    thread?: string;
    sent?: () => void;
    busy?: boolean;
  } = $props();
  let choice = $state(""),
    error = $state(""),
    approval = $state("");
  let alive = true;
  onDestroy(() => {
    alive = false;
  });
  const rows = $derived(
    inbox.threads.filter(
      (t) => !t.inactive && (!t.unavailable || t.viaFleet) && inbox.prefs[t.key]?.block !== "1"
    )
  );
  const privateApp = $derived(!!invitation && invitation.app.visibility !== "public");
  const forwarding = $derived(record?.source === "hosted" || record?.source === "client");
  const recipient = $derived(rows.find((t) => t.key === (thread || choice)));
  const audience = $derived(privateApp && recipient ? privateAudience(recipient) : undefined);
  const original = $derived(invitation && JSON.stringify({ ...invitation, audience }));
  const shrink = $derived(invitation && original && artworkSize(invitation.app) &&
    new TextEncoder().encode(original).length > maxPackage);
  let prepared = $state.raw<{ source: string; text?: string; error?: string }>();
  $effect(() => {
    if (!original || !invitation || !shrink || (privateApp && !audience)) return;
    const source = original, to = audience;
    let cancelled = false;
    void compactInvitation($state.snapshot(invitation), to)
      .then(card => {
        if (!cancelled) prepared = { source, text: chatInvitation(card, to) };
      })
      .catch(() => {
        if (!cancelled) prepared = { source, error: "The icons won’t fit in Chat. Use fewer companion apps or simpler icons." };
      });
    return () => { cancelled = true; };
  });
  const outbound = $derived.by(() => {
    if (!invitation) return { text: message };
    if (privateApp && !audience) return {};
    if (shrink) return prepared?.source === original ? prepared ?? {} : {};
    try {
      return { text: chatInvitation(invitation, audience) };
    } catch (e) {
      return { error: String(e) };
    }
  });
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
      const plan = planAppShare(record, invitation.type, recipient);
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
      const params = address(row);
      if (isTauri() && !inbox.encryptedChat) throw Error("Update the AMS node to send encrypted messages.");
      if (plan) await grantAppShare(plan, () => (valid() ? review?.plan : undefined));
      if (!valid()) throw Error("The app or chat changed. Review again.");
      await inbox.send(params, text);
      if (!thread) app.toast("ok", "Sent to " + row.title);
      sent?.();
      app.openTask("rooms", undefined, row.key);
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

<div class="send-app">
  {#if shrink && (!privateApp || audience) && !outbound.error}
    <small>{outbound.text ? "Chat includes a compact copy of the artwork." : "Fitting artwork to Chat…"}</small>
  {/if}
  {#if thread}
    <strong>To {recipient?.title ?? "Chat unavailable"}</strong>
  {:else}
    <strong class="recipient"><Icon name="rooms" size={17} />Send to</strong>
    <select
      aria-label="Choose a chat"
      bind:value={choice}
      disabled={busy}
      onchange={() => {
        approval = error = "";
      }}
    >
      <option value="">Choose a chat</option>
      {#each rows as row}
        <option value={row.key}>{row.title}{row.hint ? " · " + row.hint : ""}</option>
      {/each}
    </select>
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
  {:else if review?.plan}
    {@const plan = review.plan}
    {@const commonHost =
      plan.scopes.length > 1 && plan.scopes.every((s) => s.host === plan.scopes[0].host)
        ? plan.scopes[0].host
        : undefined}
    <div class="scopes">
      <strong
        >Access for {plan.fleet}{#if commonHost}<small>From {commonHost}</small>{/if}</strong
      >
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
          />Grant missing access to {plan.fleet}</label
        >
        <small
          >{grant
            ? "Their whole fleet gets the full services and folders, even outside this link. Revoke access in Sharing."
            : "Check to share the full services and folders with their whole fleet. Otherwise they may need to ask for access."}</small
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
  {#if error}<p role="alert">{error}</p>{/if}
  <button class="btn primary" disabled={busy || !recipient || !outbound.text} onclick={send}
    ><Icon name="rooms" size={16} />{busy
      ? "Sending…"
      : grant
        ? "Grant & send"
        : review?.plan?.changes.length || review?.reason
          ? "Send invitation only"
          : "Send to Chat"}</button
  >
</div>

<style>
  .review-link { color:var(--accent-ink);text-align:left;padding:0;border:0;background:none;font:inherit;cursor:pointer }
  .review-link:hover { text-decoration:underline }
  .send-app {
    display: flex;
    align-items: center;
    gap: 0.65em;
    flex-wrap: wrap;
    margin: 0.85em 0;
    overflow-wrap: anywhere;
  }
  select,
  strong,
  button {
    min-width: 0;
    flex: 1 1 12em;
  }
  select,
  .scopes {
    padding: 0.72em;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    color: var(--ink);
    border-radius: 0.75em;
    font: inherit;
  }
  .scopes {
    flex: 1 1 100%;
    display: grid;
    gap: 0.58em;
    min-width: 0;
  }
  .scope,
  label {
    display: flex;
    align-items: center;
    gap: 0.65em;
    border-top: 1px solid var(--line);
    padding-top: 0.58em;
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
  .send-app button.primary {
    flex-basis: 100%;
    justify-content: center;
    min-height: 2.9rem;
  }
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
    accent-color: var(--accent);
    width: 1.12em;
    height: 1.12em;
    flex: none;
    margin: 0;
  }
  @media (max-width: 540px) {
    .send-app button.primary {
      position: sticky;
      bottom: 0.6rem;
      box-shadow:
        0 0 0 0.4rem var(--surface),
        0 0.7rem 0 0.4rem var(--surface);
    }
  }
  p {
    margin: 0;
  }
</style>
