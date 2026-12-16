<script lang="ts">
  import { messageParts } from "../chat";
  import { openExternal, isTauri } from "../tauri";
  import { chatLines } from "../chat-emoji";

  let { text }: { text: string } = $props();
  const lines = $derived(chatLines(text));
  const standalone = $derived(lines.every(({ count }) => count > 0));
</script>

<span class:emoji-only={standalone}>{#each lines as part,i}{#if i}{"\n"}{/if}{#if part.count}<span class="large" class:single={part.count===1} class:short={part.count===2 || part.count===3}>{part.line}</span>{:else}{#each messageParts(part.line) as piece}{#if piece.href}<a href={piece.href} rel="noopener noreferrer" target="_blank" onclick={e=>{if(isTauri()){e.preventDefault();void openExternal(piece.href);}}}>{piece.value}</a>{:else if piece.format==="code"}<code>{piece.value}</code>{:else if piece.format==="bold"}<strong>{piece.value}</strong>{:else}{piece.value}{/if}{/each}{/if}{/each}</span>

<style>
  code {padding:.1em .32em;border-radius:.32em;background:#0003;font-size:.94em}
  a {color:inherit;text-decoration:underline;text-underline-offset:.16em;overflow-wrap:anywhere}
  span { white-space: pre-wrap; overflow-wrap: anywhere; }
  .large {
    font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
    font-size: 2.15em;
    line-height: 1.22;
    font-weight: 400;
    font-variant-emoji: emoji;
    letter-spacing: normal;
  }
  .short { font-size: 2.65em; }
  .single { font-size: 3.25em; }
</style>
