<script lang="ts">
  import history from "../../changes/history.json";
  import { currentRelease, releasesUrl, type TimelineRelease } from "../whats-changed";
  import { openExternal } from "../tauri";
  import Icon from "./tasks/Icon.svelte";

  const releases: TimelineRelease[] = [currentRelease, ...history];
  const series = [...new Set(releases.map(r => r.version.split(".").slice(0, 2).join(".")))];
  const dates = new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  const pageSize = 15;
  let limit = $state(pageSize);
  let group = $state("all");
  let query = $state("");
  let list: HTMLOListElement;
  const matches = $derived.by(() => {
    const term = query.trim().toLowerCase();
    return releases.filter(r => {
      if (group === "milestones" && !r.milestone) return false;
      if (group !== "all" && group !== "milestones" && !r.version.startsWith(group + ".")) return false;
      return !term || ("v" + r.version).includes(term)
        || r.items.some(n => (n.title + " " + n.detail).toLowerCase().includes(term));
    });
  });

  function resetList() {
    list.scrollTop = 0;
    limit = pageSize;
  }
</script>

<div class="timeline">
  <div class="filters">
    <label>
      <Icon name="search" size={17}/>
      <input type="search" aria-label="Search releases" placeholder="Search" bind:value={query} oninput={resetList}/>
    </label>
    <select aria-label="Show releases" bind:value={group} onchange={resetList}>
      <option value="all">All ({releases.length})</option>
      <option value="milestones">Milestones</option>
      {#each series as prefix}
        <option value={prefix}>{prefix}.x</option>
      {/each}
    </select>
  </div>
  <ol bind:this={list} aria-label="Release timeline">
    {#each matches.slice(0, limit) as release (release.version)}
      {@const current = release === currentRelease}
      <li class:current class:milestone={release.milestone}>
        <details>
          <summary>
            <span class="meta">
              <strong>{release.version}</strong>
              <time datetime={release.date}>{dates.format(new Date(release.date))}</time>
              {#if current}<span class="badge">This release</span>
              {:else if release.milestone}<span class="badge">Milestone</span>{/if}
            </span>
            <span class="headline">
              {release.items[0]?.title ?? "Release notes"}
              {#if release.items.length > 1}<small>+{release.items.length - 1} more</small>{/if}
            </span>
          </summary>
          {#each release.items as item, index}
            {#if index > 0}<h3>{item.title}</h3>{/if}
            <p>
              {#if item.platform && item.platform !== "all"}<b>{item.platform}</b> {/if}
              {item.detail}
            </p>
          {/each}
          <button class="link" onclick={() => openExternal(releasesUrl + "/tag/v" + release.version)}>
            View {release.version} on GitHub <Icon name="popout" size={14}/>
          </button>
        </details>
      </li>
    {:else}
      <li class="empty">No matching releases.
        <button class="link" onclick={() => { query = ""; group = "all"; resetList(); }}>Clear filters</button>
      </li>
    {/each}
    {#if matches.length > limit}
      <li class="more">
        <button class="btn small" onclick={() => limit += pageSize}>Show older releases</button>
        <span>{limit} of {matches.length}</span>
      </li>
    {/if}
  </ol>
</div>

<style>
  .timeline {
    height: 28rem;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0 var(--gutter);
  }
  .filters, label, .meta, .more, .link { display: flex; align-items: center; gap: .5rem; }
  .filters { margin: .75rem 0 .4rem; }
  label, select {
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: .7rem;
    padding: 0 .65rem;
    height: 2.45rem;
    color: var(--ink-soft);
    background: var(--surface-2);
  }
  label { flex: 1; }
  label:focus-within { border-color: var(--accent); }
  select { color: var(--ink); cursor: pointer; font: inherit; font-size: .86rem; max-width: 49%; }
  input { min-width: 0; width: 100%; background: none; color: var(--ink); border: none; padding: 0; font: inherit; font-size: max(16px, .9rem); }
  input:focus { outline: none; }
  ol {
    flex: 1;
    margin: 0;
    padding: 0 .3rem 0 0;
    list-style: none;
    overflow: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
    scrollbar-width: thin;
  }
  li { position: relative; }
  details {
    margin-left: 6px;
    border-left: 2px solid var(--line-strong);
    padding-left: 1rem;
    --mark: var(--ink-soft);
  }
  .milestone details { --mark: #71dcc6; }
  .current details { --mark: var(--accent-ink); }
  details::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 1.22rem;
    height: 10px;
    width: 10px;
    border-radius: 50%;
    background: var(--mark);
    box-shadow: 0 0 0 4px var(--surface);
  }
  li + li details { border-top: 1px solid var(--line); }
  summary { position: relative; cursor: pointer; list-style: none; padding: .9rem 1.25rem .9rem 0; }
  summary::-webkit-details-marker { display: none; }
  summary::after {
    content: "";
    position: absolute;
    top: 1.25rem;
    right: .35rem;
    width: .42rem;
    height: .42rem;
    border: solid var(--ink-soft);
    border-width: 0 2px 2px 0;
    transform: rotate(-45deg);
  }
  details[open] summary::after { transform: rotate(45deg); }
  summary:hover, details[open] summary { color: var(--accent-ink); }
  .meta { flex-wrap: wrap; gap: .3rem .6rem; color: var(--ink-soft); font-size: .78rem; }
  strong { color: var(--mark); font-size: .92rem; }
  .badge { padding: .12rem .45rem; border-radius: 1rem; background: var(--surface-2); color: var(--mark); font-weight: 600; }
  .headline, h3 { display: block; margin: .25rem 0 0; font-size: .96rem; font-weight: 650; line-height: 1.35; }
  small { white-space: nowrap; color: var(--ink-soft); font-weight: 500; }
  p, .empty, .more { font-size: .88rem; line-height: 1.45; color: var(--ink-soft); }
  p { margin: .25rem 0 .75rem; }
  summary + p { margin-top: -.45rem; }
  b { font-size: .8rem; color: var(--ink); background: var(--surface-2); padding: .06rem .33rem; border-radius: .3rem; text-transform: capitalize; }
  .link { background: none; border: none; padding: 0 0 1rem; color: var(--accent-ink); cursor: pointer; font-size: .84rem; }
  .link:hover { text-decoration: underline; }
  .more, .empty { padding: 1rem 0; justify-content: center; }
  .empty .link { margin-top: .5rem; }
  @media (max-height: 430px) {
    .filters { margin: .25rem 0; }
    select, label { height: 2rem; }
  }
</style>
