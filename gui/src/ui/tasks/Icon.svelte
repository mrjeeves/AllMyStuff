<script lang="ts">
  let { name, size = 18 }: { name: string; size?: number } = $props();
  const paths: Record<string, string> = {
    home: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    bell: "M18 9a6 6 0 1 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 20a2.5 2.5 0 0 0 4 0M12 2v1",
    rooms: "M3 4h18v13H9l-6 4z M7 9h10 M7 13h6",
    terminal: "M2 4h20v16H2z M6 9l3 3-3 3m6 0h5",
    performance: "M2 12h5l3-8 4 16 3-8h5",
    agents: "M10 3c.6 6.3 2.7 8.4 9 9-6.3.6-8.4 2.7-9 9-.6-6.3-2.7-8.4-9-9 6.3-.6 8.4-2.7 9-9ZM19 1v6m-3-3h6m-2 13v4m-2-2h4",
    devices: "M4 3h6v5H4z M15 3h5v5h-5z M9 16h6v5H9z M7 8v4h10V8 M12 12v4",
    remote: "M2 4h20v13H2z M12 17v4m-5 0h10",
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
    refresh: "M20 10a8 8 0 1 0-.8 6 M20 4v6h-6",
    popout: "M13 4h7v7m0-7-9 9m-2-8H4v15h15v-5",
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
    mesh: "M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6z M5 16v-4h14v4M12 8v4",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
    edit: "M4 15L17 2l5 5-13 13-6 1z M14 5l5 5",
    claim: "M2 4h20v13H2z M12 17v4m-5 0h10 M9 10.5h6m-3-3v6",
    alert: "M12 2L1 21h22zM12 9v4m0 4v.1",
    next: "M9 5l7 7-7 7",
    keypad: "M5 5h.1 M12 5h.1 M19 5h.1 M5 12h.1 M12 12h.1 M19 12h.1 M5 19h.1 M12 19h.1 M19 19h.1",
    lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
    close: "M5 5l14 14M19 5L5 19",
    eye: "M2 12q10-15 20 0-10 15-20 0z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    copy: "M8 8h13v13H8z M5 16H3V3h13v2",
    add: "M12 4v16M4 12h16",
    Tasks: "M4 12h16m-7-7 7 7-7 7",
  };
  const aliases: Record<string, string> = { device: "remote", networking: "mesh", Computers: "remote", Folders: "files", Shares: "sharing",
    Support: "support", Terminals: "terminal", share: "sharing", map: "Drives", use: "sites", help: "support" };
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === "keypad" ? 3.6 : 1.8}
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">
  <path d={paths[aliases[name] ?? name]} />
</svg>
