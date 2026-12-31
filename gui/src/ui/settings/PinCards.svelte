<script lang="ts">
  import { desk, isOwner, me } from "../../owner-desk.svelte";
  import { app } from "../../store.svelte";
  import PinMark from "./PinMark.svelte";

  type Pin = "fleet" | "owner" | "manager";
  let {
    selected,
    active,
    disabled,
    choose,
  }: {
    selected: Pin;
    active: boolean;
    disabled: boolean;
    choose: (pin: Pin) => void;
  } = $props();
  const rules = $derived(desk.rules);
  const enabled = $derived(rules && [rules.add, rules.remove, rules.managers].includes("manager"));
  const manager = $derived(app.fleetRoleOf(me()) === "manager");
  const cards = $derived([
    {
      id: "fleet",
      icon: "shield",
      name: "Fleet PIN",
      scope: "Shared across the fleet",
      state: active ? "Active" : "Recommended",
      purpose: "Protects Security and the fleet key. The AMS lock screen is optional.",
    },
    {
      id: "owner",
      icon: "crown",
      name: "Owner PIN",
      scope: "Shared by owners",
      state:
        rules === null
          ? "Unavailable"
          : !rules
            ? "Not set"
            : isOwner() && !rules.keys[me()]
              ? "Join"
              : "Active",
      purpose: "Protects ownership changes, approval rules and the Owner PIN itself.",
    },
    {
      id: "manager",
      icon: "keypad",
      name: "Manager PIN",
      scope: "One per manager device",
      state:
        rules === null
          ? "Unavailable"
          : !enabled
            ? "Off"
            : manager
              ? rules?.manager_keys?.[me()]
                ? "Registered"
                : "Set up"
              : "Enabled",
      purpose: "Confirms each change an owner has allowed on a registered device.",
    },
  ] as const);
</script>

<div class="cards" role="group" aria-label="PIN settings">
  {#each cards as card}
    <button
      class={card.id}
      type="button"
      aria-label={card.name}
      aria-pressed={selected === card.id}
      {disabled}
      onclick={() => choose(card.id)}
    >
      <span class="mark"><PinMark icon={card.icon} /></span>
      <span class="state" class:live={["Active", "Enabled", "Registered"].includes(card.state)}
        >{card.state}</span
      >
      <span class="name">{card.name}</span>
      <span class="scope">{card.scope}</span>
      <span class="effect">{card.purpose}</span>
    </button>
  {/each}
</div>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.8rem;
  }
  button {
    --tint: var(--fleet);
    display: grid;
    grid-template-columns: 1fr auto;
    align-content: start;
    align-items: center;
    background:
      linear-gradient(135deg, color-mix(in srgb, var(--tint) 10%, transparent), transparent 65%),
      var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: 1.1rem;
    font: inherit;
    cursor: pointer;
    padding: 1rem;
    text-align: left;
    min-width: 0;
    line-height: 1.3;
  }
  button.owner {
    --tint: var(--owner);
  }
  button.manager {
    --tint: var(--manager);
  }
  button[aria-pressed="true"] {
    border-color: var(--tint);
    box-shadow: inset 0 0 0 1px var(--tint);
    background:
      linear-gradient(140deg, color-mix(in srgb, var(--tint) 17%, transparent), transparent 85%),
      var(--surface);
  }
  button:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 3px;
  }
  @media (hover: hover) {
    button:hover:not(:disabled) {
      border-color: var(--tint);
    }
  }
  button:disabled {
    cursor: default;
  }
  .state {
    font-size: 0.76rem;
    font-weight: 650;
    color: var(--ink-soft);
    text-align: right;
  }
  .live {
    color: var(--ok);
  }
  .live:before {
    content: "";
    display: inline-block;
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background: currentColor;
    margin-right: 0.35rem;
    vertical-align: 0.08rem;
  }
  .name,
  .scope,
  .effect {
    grid-column: 1/-1;
  }
  .name {
    font-weight: 750;
    font-size: 1.18rem;
    margin-top: 0.75rem;
    letter-spacing: -0.025em;
  }
  .scope {
    font-size: 0.81rem;
    color: var(--tint);
    font-weight: 600;
    margin-top: 0.18rem;
  }
  .effect {
    font-size: 0.89rem;
    margin-top: 0.65rem;
    color: var(--ink-soft);
    line-height: 1.42;
  }
  @container pins (max-width:43rem) {
    .cards {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.5rem;
    }
    button {
      grid-template-columns: auto minmax(0, 1fr) auto;
      column-gap: 0.75rem;
      padding: 0.8rem;
    }
    .mark {
      grid-column: 1;
      grid-row: 1/3;
      --mark-size: 2.4rem;
    }
    .name {
      grid-column: 2;
      grid-row: 1;
      margin: 0;
      font-size: 1.06rem;
    }
    .scope {
      grid-column: 2/-1;
      grid-row: 2;
      margin-top: 0.06rem;
    }
    .state {
      grid-row: 1;
      grid-column: 3;
    }
    .effect {
      grid-column: 2/-1;
      margin-top: 0.3rem;
      font-size: 0.85rem;
    }
  }
  @container pins (max-width:22rem) {
    button {
      column-gap: 0.8rem;
    }
    .effect {
      grid-column: 1/-1;
      margin-top:.6rem;
    }
    .state {
      font-size: 0.71rem;
    }
    .mark {
      --mark-size: 2.15rem;
    }
  }
</style>
