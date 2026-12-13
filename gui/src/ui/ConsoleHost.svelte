<script lang="ts">
  // The body of a dedicated console window (opened with `?console=<node>`):
  // boot the store, wait for the target machine to be *ready* — found on
  // the mesh, its AllMyStuff presence landed, and its relationship
  // resolved (yours / shared) — then open the session in this window and
  // keep the OS window title naming the machine. The main window never
  // renders this — it opens console windows instead of popovers.
  //
  // Readiness is staged, never a one-shot gate: this window's store boots
  // from nothing, and the facts arrive in order (mesh node → presence →
  // fleet roster, which is what flips your owner machine to "yours"). A
  // gate that fired on the first stage would refuse machines that are
  // perfectly yours a beat later.
  import { onMount } from "svelte";
  import { app, consoleVideoLayoutKey } from "../store.svelte";
  import { savedConsolePopouts, setWindowTitle, type SavedConsolePopout } from "../tauri";
  import { displayName, isAppNode } from "../types";
  import Console from "./Console.svelte";
  import Toasts from "./Toasts.svelte";

  let { target }: { target: string } = $props();

  let attempted = $state(false);
  const query = new URLSearchParams(window.location.search);
  let sourceKey = $state(query.get("source") ?? undefined);
  let viewOnly = $state(query.get("viewOnly") === "1");
  let savedPopouts = $state<SavedConsolePopout[] | null>(null);
  const restored = new Set<string>();
  const node = $derived(app.machineByAnyId(target));

  const stage = $derived.by(() => {
    const n = node;
    if (!n) return "finding" as const;
    if (!isAppNode(n)) return "presence" as const;
    // A dialed CEC customer never becomes "yours" — you don't claim them,
    // they approve you — so waiting on the relationship stage would park this
    // window at "resolving whether it's yours…" forever. Their consent grant
    // is the authorization, enforced by their node on every leg; the window
    // is ready as soon as the machine and its presence are here.
    if (n.relationship.kind === "unclaimed" && !app.isCecCustomer(n.id))
      return "relationship" as const;
    return "ready" as const;
  });

  onMount(() => {
    void app.init();
    void savedConsolePopouts(target).then((popouts) => (savedPopouts = popouts));
    const stop = import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) =>
      getCurrentWebviewWindow().listen<[string | null, boolean]>(
        "allmystuff://console-selection", ({ payload }) => {
          sourceKey = payload[0] ?? undefined;
          viewOnly = payload[1];
          if (!app.consoleNodeId) return;
          if (viewOnly) app.startViewingOnly();
          const input = app.consoleVideoInputs(app.consoleNodeId).find(c => consoleVideoLayoutKey(c.id) === sourceKey);
          if (input) app.setConsoleInput(input.id);
        },
      ));
    return () => { void stop.then(unlisten => unlisten()); };
  });

  $effect(() => {
    if (attempted || app.consoleNodeId || stage !== "ready" || savedPopouts === null) return;
    attempted = true;
    app.openConsoleHere(node!.id, sourceKey, viewOnly);
  });

  // Match the saved layout against the console's current sources. A camera
  // or monitor can arrive with a later presence snapshot.
  $effect(() => {
    const id = app.consoleNodeId;
    if (!id || !savedPopouts?.length) return;
    for (const cap of app.consoleVideoInputs(id)) {
      const source = consoleVideoLayoutKey(cap.id);
      if (restored.has(source)) continue;
      if (source === sourceKey) {
        restored.add(source);
        continue;
      }
      const saved = savedPopouts.find((window) => window.source === source);
      if (!saved) continue;
      restored.add(source);
      void app.popOutConsoleInput(cap.id, saved.decoder, true);
    }
  });

  // The CEC support-console fix: this window pops the instant a customer
  // approves, and their display capability can land AFTER `openConsoleHere`
  // already ran with an empty catalog — leaving the stage blank forever
  // (no stream ever established). Re-drive the input wire the moment a
  // video input for the open target appears, whatever path it arrived by.
  // Reading `consoleVideoInputs` here makes this effect re-run when the
  // catalog gains one; `ensureConsoleInput` is idempotent (no-ops once an
  // input is picked), so a normal console never re-wires.
  $effect(() => {
    const id = app.consoleNodeId;
    if (!id || app.consoleInput) return;
    if (app.consoleVideoInputs(id).length > 0) app.ensureConsoleInput();
  });

  $effect(() => {
    const n = app.consoleNode;
    if (n) void setWindowTitle(`${displayName(n)}: AllMyStuff console`);
  });
</script>

<div class="host">
  {#if app.consoleNodeId}
    <Console windowed={true} />
  {:else if attempted}
    <div class="notice">
      <div class="glyph">🚫</div>
      <p>Couldn't open a console for this machine: see the message that just
        popped for the reason. Close this window and try again from the graph.</p>
    </div>
  {:else if stage === "relationship"}
    <div class="notice">
      <div class="glyph">🔗</div>
      <p><b>{displayName(node!)}</b> is here: resolving whether it's yours
        (fleet roster loading)… If this machine was never claimed or shared,
        do that from the graph first and this window will pick it up.</p>
    </div>
  {:else if stage === "presence"}
    <div class="notice">
      <div class="glyph">📡</div>
      <p><b>{displayName(node!)}</b> is on the mesh: waiting for its
        AllMyStuff presence (its devices and ownership) to land…</p>
    </div>
  {:else}
    <div class="notice">
      <div class="glyph">📡</div>
      <p>Finding this machine on the mesh…</p>
    </div>
  {/if}
  <Toasts />
</div>

<style>
  .host {
    --ui-font-unit: var(--console-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    height: calc(100dvh - var(--title-inset, 0px));
    background: #14121f;
  }
  .notice {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    color: #9a93b8;
    text-align: center;
    padding: 2rem;
  }
  .glyph {
    font-size: calc(2.6 * var(--ui-font-unit, 1rem));
  }
  .notice p {
    max-width: 26rem;
    font-size: calc(0.9 * var(--ui-font-unit, 1rem));
    line-height: 1.5;
  }
  .notice b {
    color: #d7d2ec;
  }
</style>
