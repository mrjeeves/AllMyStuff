<script lang="ts">
  import { importPackage } from "../../bundle-cache";
  import { parsePackage, type Installation } from "../../fleet-apps";
  import {app} from "../../store.svelte";
  import {verifyPage,pageLimit} from "../../domain-format";
  import {intent} from "../../domain-library";
  import Icon from "./Icon.svelte";

  let { review, reviewing }: { review: (entry: Installation) => void; reviewing: boolean } = $props();
  let text = $state(""),
    problem = $state(""),
    reading = $state(false);
  let field=$state<HTMLTextAreaElement>();
  const action=$derived.by(()=>{
    try{return intent(text.trim()).id?"View app":"Add library";}
    catch{return "Review invitation";}
  });
  function domain(link:string,key=""){
    intent(link);
    field?.closest("dialog")?.close();
    app.openTask("library","domain:"+link,key||undefined);
  }
  function preview(input: string, file = false) {
    try {
      if(/^(https:|ams:)/.test(input.trim())){domain(input.trim());return;}
      const entry = parsePackage(input);
      if(entry.app.page?.bundle && !file) throw Error("Choose the complete .amsapp file with its assets.");
      problem = "";
      review(entry);
    } catch (error) {
      problem =
        error instanceof SyntaxError ? "Check the file or paste the complete app invitation." : String(error);
    }
  }
  async function fileSelected(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    reading = true;
    try {
      if(file.name.toLowerCase().endsWith(".amslib")){
        if(file.size>pageLimit)throw Error("Choose a smaller library file.");
        const root=await verifyPage(new Uint8Array(await file.arrayBuffer()));
        if(input.closest("dialog")?.open)domain(root.pin.url,JSON.stringify(root.pin));
        return;
      }
      const data = await importPackage(file,parsePackage);
      if (input.closest("dialog")?.open) preview(data,true);
    } catch (e) {
      problem = String(e);
    } finally {
      reading = false;
    }
  }
</script>

{#if !reviewing}
  <p>
    Got an app in Chat? Choose <strong>Review app</strong> in the message. For a file or a copied invitation, start
    here.
  </p>
  <label class="file">
    <input
      type="file"
      aria-label="Open app file"
      accept=".json,.amsapp,.amslib"
      disabled={reading}
      onchange={(e) => fileSelected(e.currentTarget)}
    />
    <Icon name="download" size={26} />
    <strong>{reading ? "Reading file…" : "Open app file"}</strong>
    <small>Choose an .amsapp, .amslib or .json file</small>
  </label>
  <label
    >Or paste an invitation or library link
    <textarea bind:this={field}
      placeholder="Paste the invitation you copied"
      bind:value={text}
      oninput={() => (problem = "")}
      rows="4"
      spellcheck="false"
    ></textarea>
  </label>
  {#if problem}<p role="alert">{problem}</p>{/if}
  <div class="footer">
    <small>You’ll review access before installing.</small>
    <button class="btn primary" disabled={reading || !text.trim()} onclick={() => preview(text)}
      >{action}</button
    >
  </div>
{/if}

<style>
  p {
    line-height: 1.5;
    color: var(--ink-soft);
  }
  label {
    display: grid;
    gap: 0.55em;
    margin: 1.25em 0;
  }
  .file {
    position: relative;
    justify-items: center;
    gap: 0.4em;
    padding: 1.55rem 0.5rem;
    cursor: pointer;
    text-align: center;
    border: 1px dashed var(--line-strong);
    border-radius: 0.95rem;
    background: var(--bg);
    color: var(--accent-ink);
  }
  .file input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .file:hover,
  .file:focus-within {
    border-color: var(--accent-ink);
    background: var(--surface-2);
  }
  .file:focus-within {
    outline: 2px solid var(--accent-ink);
    outline-offset: 2px;
  }
  textarea {
    resize: vertical;
    min-width: 0;
    width: 100%;
    padding: 0.75em;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.6em;
    font: inherit;
  }
  small {
    font-size: 0.92em;
    line-height: 1.4;
    color: var(--ink-soft);
  }
  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8em;
  }
  .footer small {
    flex: 1 1 11em;
  }
  button {
    margin-left: auto;
  }
  [role="alert"] {
    color: var(--warn);
  }
</style>
