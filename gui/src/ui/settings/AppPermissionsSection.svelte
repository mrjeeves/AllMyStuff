<script lang="ts">
  import { permissions } from "../../app-permissions.svelte";
  import { labels, type Policy } from "../../app-permissions";
  const options: { id: Policy; label: string; description: string }[] = [
    {
      id: "ask",
      label: "Ask before allowing",
      description: "Decide for this session or remember a choice on this device.",
    },
    { id: "once", label: "Ask every session", description: "Allow access for one open app at a time." },
    {
      id: "block",
      label: "Block requests",
      description: "Keep names private and block user app connections. Local drafts remain available.",
    },
  ];
</script>

<h2>App permissions</h2>
<p>
  These controls apply to User apps on this device. Changing the setting clears saved choices and ends current
  permissions. AMS continues to sync the fleet library.
</p>
<fieldset>
  <legend>When an app asks for access</legend>
  {#each options as option}
    <label
      ><input
        type="radio"
        name="app-control"
        checked={permissions.preferences.mode === option.id}
        onchange={() => permissions.setMode(option.id)}
      />
      <span><strong>{option.label}</strong><small>{option.description}</small></span></label
    >
  {/each}
</fieldset>
<h3>Remembered choices</h3>
{#each permissions.preferences.choices as choice}
  <div>
    <span
      ><strong>{choice.name} · {labels[choice.permission]}</strong>
      <small>{choice.appId} · {choice.allowed ? "Allowed" : "Blocked"}</small></span
    >
    <button class="btn small" onclick={() => permissions.forget(choice)}>Forget</button>
  </div>
{:else}
  <p>No permissions saved on this device.</p>
{/each}
<button class="btn" onclick={() => permissions.forget()}>Reset all app permissions</button>
<p>
  Review existing service mappings in Services and grants in Sharing separately. This setting cannot recall data
  already shared.
</p>
{#if permissions.error}<p role="alert">{permissions.error}</p>{/if}

<style>
  label,
  div {
    display: flex;
    gap: 0.75em;
    align-items: center;
    padding: 0.8em 0;
  }
  fieldset {
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: 1em;
    padding: 0.8em 1em;
  }
  span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  p,
  small {
    display: block;
    color: var(--ink-soft);
    line-height: 1.5;
  }
  input {
    accent-color: var(--accent);
  }
</style>
