<script lang="ts">
  let { name, size = 18 }: { name: string; size?: number } = $props();
  const paths: Record<string, string> = {
    info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 7v.1M10.5 11H12v6M10 17h4",
    scan: "M2 7V4q0-2 2-2h3M17 2h3q2 0 2 2v3M22 17v3q0 2-2 2h-3M7 22H4q-2 0-2-2v-3M6 6h4v4H6zM14 6h4v4h-4zM6 14h4v4H6zM14 14h1v2h3v2M14 18h.1M18 14h.1",
    film: "M3 9h18v10q0 2-2 2H5q-2 0-2-2z M3 9 2 5l18-3 1 4L3 9 M7 4l3 4m3-5 3 4 M10 12l5 3-5 3z",
    mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3m-4 0h8",
    micOff: "M3 3l18 18 M9 9v3a3 3 0 0 0 5 2 M10 3a3 3 0 0 1 5 2v5 M5 10v2a7 7 0 0 0 11 5 M19 10v2l-.4 2 M12 19v3m-4 0h8",
    sendUp: "M12 20V4M5 11l7-7 7 7",
    music: "M9 17V5l12-3v12M9 9l12-3 M9 18a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0 M21 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0",
    brush: "M9 14 19 3q2-2 3 1L12 17M3 21q3-1 2-4c0-4 7-4 7 0 0 3-4 5-9 4z",
    game: "M8 6h8q4 0 5 5l1 6q0 5-6-1H8q-6 6-6 1l1-6q1-5 5-5z M6 11h4M8 9v4m7-1h.1m2.9-2h.1",
    server: "M3 4h18v6H3zM3 14h18v6H3zM6 7h2m-2 10h2",
    code: "M7 6l-5 6 5 6m10-12 5 6-5 6M14 3l-4 18",
    calendar:"M3 5h18v16H3z M3 10h18M8 3v4m8-4v4m-9 7h1m3 0h1m3 0h1m-9 3h1m3 0h1",
    book:"M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
    bolt:"M14 2 4 14h7l-1 8 10-12h-7z",
    cube:"M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5m-9 5v10",
    shield: "M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5z M8.5 11.5l2.5 2.5 5-5",
    always: "M12 12C9 7 8 6 6 6a5 5 0 0 0 0 12c2 0 3-1 6-6s4-6 6-6a5 5 0 0 1 0 12c-2 0-3-1-6-6",
    leave: "M10 4H4v16h6m0-8h11m-5-5 5 5-5 5",
    users: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 3.5a4 4 0 0 1 0 7.5 M17 14q5 .5 5 7",
    home: "M3 11l9-8 9 8v10h-6v-7H9v7H3z",
    apps: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    layouts: "M3 4h18v16H3z M3 10h18 M11 10v10",
    trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
    bell: "M18 9a6 6 0 1 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 20a2.5 2.5 0 0 0 4 0M12 2v1",
    rooms: "M3 4h18v13H9l-6 4z M7 9h10 M7 13h6",
    terminal: "M2 4h20v16H2z M6 9l3 3-3 3m6 0h5",
    storage: "M3 6a9 3.5 0 0 0 18 0 9 3.5 0 0 0-18 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0",
    toolbox: "M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 11v3h4v-3",
    power: "M12 2v10M6 5a9 9 0 1 0 12 0",
    wifi: "M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.01",
    attach: "M10 13a5 5 0 0 0 7 .1l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.1l-4 4a5 5 0 0 0 7 7l2-2",
    performance: "M2 12h5l3-8 4 16 3-8h5",
    agents: "M10 3c.6 6.3 2.7 8.4 9 9-6.3.6-8.4 2.7-9 9-.6-6.3-2.7-8.4-9-9 6.3-.6 8.4-2.7 9-9ZM19 1v6m-3-3h6m-2 13v4m-2-2h4",
    devices: "M4 3h6v5H4z M15 3h5v5h-5z M9 16h6v5H9z M7 8v4h10V8 M12 12v4",
    monitorPhone: "M19 5.5V4.7A1.7 1.7 0 0 0 17.3 3H3.2a1.7 1.7 0 0 0-1.7 1.7v9.6A1.7 1.7 0 0 0 3.2 16H11 M8.5 16v4H5m3.5 0H11 M15.5 8h5.5a1.5 1.5 0 0 1 1.5 1.5V20a1.5 1.5 0 0 1-1.5 1.5h-5.5A1.5 1.5 0 0 1 14 20V9.5A1.5 1.5 0 0 1 15.5 8Z M17.5 18.5H19",
    remote: "M2 4h20v13H2z M12 17v4m-5 0h10",
    pointer: "M4 3l16 7-7 2 5.5 6-3 2.5L10 14l-3 6z",
    call: "M7 3H4a2 2 0 0 0-2 2c1 9 8 16 17 17a2 2 0 0 0 2-2v-3l-5-2-2 2a17 17 0 0 1-7-7l2-2z",
    upload: "M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
    camera: "M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    photos: "M7 3h14v14H7z M3 7v14h14 M7 14l4-4 4 4 2-2 4 4 M17 7h.1",
    files: "M2 5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11H2z",
    newFolder: "M2 5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11H2zM9 13h6m-3-3v6",
    sites: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-9 10 0 20 9-10 0-20",
    sharing: "M8 11l8-5m-8 7 8 5 M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    support: "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0 M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M5 5l4 4m6 6 4 4M5 19l4-4m6-6 4-4",
    KVMs: "M4 2v4m3-4v4M2 6h7v5l-3 2v4a4 4 0 0 0 8 0V9a3 3 0 0 1 6 0v6m-2 0h4v6h-4z",
    Drives: "M2 13l4-9h12l4 9v7H2z M2 13h20M6 16h2m3 0h1",
    back: "M15 5l-7 7 7 7",
    up: "M12 20V4m-7 7 7-7 7 7",
    recent: "M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6M12 7v5l3.5 2",
    refresh: "M20 10a8 8 0 1 0-.8 6 M20 4v6h-6",
    popout: "M13 4h7v7m0-7-9 9m-2-8H4v15h15v-5",
    grid: "M3 3h18v18H3z M12 3v18 M3 12h18",
    list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
    download: "M12 2v12m-5-5 5 5 5-5M4 16v5h16v-5",
    transfer: "M6 19V4m-4 4 4-4 4 4m8-3v15m-4-4 4 4 4-4",
    rightPanel: "M3 4h18v16H3zM15 4v16",
    leftPanel: "M3 4h18v16H3zM9 4v16",
    picture: "M3 4h18v16H3zM4 17l5-6 4 4 3-3 5 5M16 8h.01",
    settings: "M9.5 2h5l.6 2.5 2 1.2 2.5-.7 2.4 4.1-1.9 1.8v2.2l1.9 1.8-2.4 4.1-2.5-.7-2 1.2-.6 2.5h-5l-.6-2.5-2-1.2-2.5.7L2 14.9l1.9-1.8v-2.2L2 9.1 4.4 5l2.5.7 2-1.2zM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0",
    Services: "M3 6a9 4 0 1 0 18 0A9 4 0 1 0 3 6v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0",
    offer: "M3 3h14v12H7l-4 4z M20 9h2v13l-4-4h-7",
    host: "M12 9v12 M6 5q-6 6 0 12 M18 5q6 6 0 12 M9 8q-3 3 0 6 M15 8q3 3 0 6",
    menu: "M4 6h16M4 12h16M4 18h16",
    pin: "M7 3h10l-2 2v5l4 4v1H5v-1l4-4V5z M12 15v7",
    exclude: "M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M6 6l12 12",
    mesh: "M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6z M5 16v-4h14v4M12 8v4",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
    edit: "M4 15L17 2l5 5-13 13-6 1z M14 5l5 5",
    claim: "M2 4h20v13H2z M12 17v4m-5 0h10 M9 10.5h6m-3-3v6",
    alert: "M12 2L1 21h22zM12 9v4m0 4v.1",
    next: "M9 5l7 7-7 7",
    type: "M3 7V4h13v3M9.5 4v16M6 20h7M15 13v-2h7v2M18.5 11v9M16.5 20h4",
    keypad: "M5 5h.1 M12 5h.1 M19 5h.1 M5 12h.1 M12 12h.1 M19 12h.1 M5 19h.1 M12 19h.1 M19 19h.1",
    lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
    close: "M5 5l14 14M19 5L5 19",
    eye: "M2 12q10-15 20 0-10 15-20 0z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    copy: "M8 8h13v13H8z M5 16H3V3h13v2",
    add: "M12 4v16M4 12h16",
    Phones: "M6 2h12v20H6z M11 19h2",
    Browsers: "M2 4h20v16H2z M2 9h20 M5 6.5h1 M8 6.5h1",
    Tasks: "M4 12h16m-7-7 7 7-7 7",
  };
  const aliases: Record<string, string> = { security: "shield", device: "remote", networking: "mesh", Computers: "remote", Folders: "files", Shares: "sharing",
    Support: "support", Terminals: "terminal", share: "sharing", map: "Drives", use: "sites", help: "support" };
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === "keypad" ? 3.6 : 1.8}
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">
  {#if name === "venn"}
    <g fill="currentColor" fill-opacity=".09" stroke-width="1.65">
      <circle cx="12" cy="8" r="6.3"/>
      <circle cx="7.8" cy="15.3" r="6.3"/>
      <circle cx="16.2" cy="15.3" r="6.3"/>
    </g>
  {:else if name === "people"}
    <g fill="currentColor" stroke="none">
      <g opacity=".65">
        <circle cx="16" cy="6.8" r="3.7" />
        <path d="M9 16.8c0-3.1 3.4-5.1 7-5.1s7 2 7 5.1c0 1-.6 1.5-1.6 1.5H10.6c-1 0-1.6-.5-1.6-1.5Z" />
      </g>
      <circle cx="8.5" cy="8.8" r="4" />
      <path d="M1 19.4c0-3.3 3.6-5.4 7.5-5.4s7.5 2.1 7.5 5.4c0 1-.7 1.6-1.7 1.6H2.7C1.7 21 1 20.4 1 19.4Z" />
    </g>
  {:else}
    <path d={paths[aliases[name] ?? name] || paths.apps} />
  {/if}
</svg>
