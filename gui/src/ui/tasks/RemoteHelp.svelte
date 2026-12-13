<script lang="ts">
  const hint = "Remote Control lets this fleet see all screens and use the keyboard, mouse, audio and clipboard. To share just a screen or window, start a call in Chat.";
</script>
<sup class="remote-help">
  <button type="button" aria-label={hint} onclick={(e) => e.currentTarget.focus()}>?</button>
  <span role="tooltip">{hint}</span>
</sup>

<style>
  sup.remote-help { display:inline-flex; position:relative; margin-left:4px; vertical-align:super; align-self:center; top:-.25em; font:600 11px/1.3 system-ui }
  .remote-help button { display:grid;place-items:center;border-radius:50%; background:#27223b; color:#e3ceff; border:1px solid #8c74aa; width:16px; height:16px; padding:0;cursor:help }
  .remote-help span { position:absolute;z-index:10;display:none;top:calc(100% + 6px);left:50%;transform:translateX(-50%);width:min(258px,60vw);font:500 13px/1.45 system-ui;letter-spacing:0;text-align:left;white-space:normal;background:#242035;color:#faf8ff;border:1px solid #675980;border-radius:10px;box-shadow:0 6px 20px #0007;padding:10px 12px }
  .remote-help:hover span,.remote-help:focus-within span { display:block }
</style>