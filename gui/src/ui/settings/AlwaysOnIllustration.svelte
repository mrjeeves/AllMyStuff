<script lang="ts">
  let { platform, systemService }: { platform?: string; systemService: boolean } = $props();
</script>

<figure>
  <figcaption>What happens when you quit AllMyStuff?</figcaption>
  <div class="comparison">
    <div class="scenario">
      <strong>App only</strong>
      <div class="flow">
        <span class="window-icon" aria-hidden="true">×</span>
        <span class="link" aria-hidden="true"></span>
        <span class="device-status"><span aria-hidden="true"></span>Device offline</span>
      </div>
      <p>Quitting the app ends connections to this device.</p>
    </div>
    <div class="scenario with-service">
      <strong>With the background service</strong>
      <div class="flow">
        <span class="window-icon" aria-hidden="true">×</span>
        <span class="link" aria-hidden="true"></span>
        <span class="device-status"><span aria-hidden="true"></span>Device reachable</span>
      </div>
      <p>Authorized devices can still connect while the service is running.</p>
    </div>
  </div>
  <p class="note">
    {#if systemService}
      The service can start at boot before anyone signs in.
    {:else if platform === "macos"}
      The macOS service starts when you sign in and runs until you sign out.
    {:else if platform === "linux"}
      On Linux, user lingering lets the service start at boot and keep running after sign-out.
    {:else}
      Startup and sign-out behavior depend on the operating system.
    {/if}
    Remote screen access depends on the OS and desktop session.
  </p>
</figure>

<style>
  figure {
    margin: 0;
    padding: 0.85rem;
    border: 1px solid var(--line);
    border-radius: var(--r-md);
    background: var(--surface);
  }
  figcaption {
    margin-bottom: 0.65rem;
    font-size: 0.96rem;
    font-weight: 700;
  }
  .comparison {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 13.5rem), 1fr));
    gap: 0.6rem;
  }
  .scenario {
    display: grid;
    align-content: start;
    gap: 0.55rem;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--bg);
    font-size: 0.82rem;
  }
  .with-service {
    background: linear-gradient(110deg, var(--bg) 40%, var(--ok-soft)), var(--bg);
    border-color: color-mix(in oklch, var(--line), var(--ok) 30%);
  }
  .flow {
    display: flex;
    align-items: center;
    max-width: 25rem;
    min-height: 2.5rem;
    color: var(--ink-soft);
  }
  .window-icon {
    display: grid;
    place-items: center;
    width: 2.85rem;
    height: 1.95rem;
    flex: 0 0 auto;
    padding-top: 0.2rem;
    border: 1px solid var(--line-strong);
    border-radius: 0.32rem;
    background: linear-gradient(var(--line) 0.32rem, var(--surface-2) 0.32rem);
    font-size: 1rem;
  }
  .link {
    flex: 1 0 0.8rem;
    border-top: 1px dashed var(--ink-faint);
  }
  .device-status {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    padding: 0.28rem 0.55rem;
    font-size: 0.73rem;
    font-weight: 650;
  }
  .device-status span {
    width: 0.45rem;
    height: 0.45rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: currentColor;
  }
  .with-service .link { border-top: 1px solid var(--ok); }
  .with-service .device-status { border-color: var(--ok); color: var(--ok); }
  p { margin: 0; font-size: 0.78rem; line-height: 1.45; color: var(--ink-soft); }
  .note { margin-top: 0.6rem; }
</style>
