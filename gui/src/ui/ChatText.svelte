<script lang="ts">
  import { chatLines } from "../chat-emoji";

  let { text }: { text: string } = $props();
  const lines = $derived(chatLines(text));
  const standalone = $derived(lines.every(({ count }) => count > 0));
</script>

<span class:emoji-only={standalone}>{#each lines as part,i}{#if i}{"\n"}{/if}{#if part.count}<span class="large" class:single={part.count===1} class:short={part.count===2 || part.count===3}>{part.line}</span>{:else}{part.line}{/if}{/each}</span>

<style>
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
