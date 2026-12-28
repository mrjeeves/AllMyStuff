// Injected as text into the opaque sandbox only. Never parse an app's markup
// or create object URLs for its scripts in the privileged AMS document.
// Keep writable caches inside the app's virtual IndexedDB so file sync can
// carry them. The immutable installation is a read-through fallback only.
function installWebCache(start, assets) {
  const address = (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input), start);
    if (
      url.origin !== start.origin ||
      url.username ||
      url.password ||
      (input instanceof Request && input.method !== "GET")
    )
      throw TypeError("Expected an app GET request.");
    url.hash = "";
    return url.href;
  };
  let opening;
  async function access(op, key, value) {
    const db = await (opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open("ams.web-cache.v1", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("responses");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    return new Promise((resolve, reject) => {
      const tx = db.transaction("responses", op === "get" || op === "getAllKeys" ? "readonly" : "readwrite");
      const store = tx.objectStore("responses");
      const req =
        op === "put" ? store.put(value, key) : op === "getAllKeys" ? store.getAllKeys() : store[op](key);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function names() {
    return (await access("getAllKeys")).filter((k) => typeof k === "string");
  }
  const cache = (name) => ({
    async put(input, response) {
      const key = address(input);
      if (!response.ok || response.status === 206)
        throw TypeError("Expected a complete, successful response.");
      await access("put", [name, key], {
        body: await response.arrayBuffer(),
        headers: [...response.headers],
        status: response.status,
      });
    },
    async match(input) {
      const row = await access("get", [name, address(input)]);
      if (row) return new Response([204, 205].includes(row.status) ? null : row.body, row);
    },
    async keys() {
      return (await access("getAllKeys"))
        .filter((k) => Array.isArray(k) && k[0] === name)
        .map((k) => new Request(k[1]));
    },
    async delete(input) {
      if (!(await this.match(input))) return false;
      await access("delete", [name, address(input)]);
      return true;
    },
    async add(input) {
      await this.put(input, await fetch(input));
    },
    async addAll(inputs) {
      for (const input of inputs) await this.add(input);
    },
  });
  Object.defineProperty(window, "caches", {
    value: {
      async open(name) {
        name = String(name);
        await access("put", name, true);
        return cache(name);
      },
      keys: names,
      async has(name) {
        return !!(await access("get", String(name)));
      },
      async delete(name) {
        name = String(name);
        if (!(await this.has(name))) return false;
        for (const req of await cache(name).keys()) await access("delete", [name, req.url]);
        await access("delete", name);
        return true;
      },
      async match(input, options) {
        for (const name of options?.cacheName ? [options.cacheName] : await names()) {
          const hit = await cache(name).match(input);
          if (hit) return hit;
        }
        if (options?.cacheName) return;
        const url = new URL(address(input));
        const asset = assets.get(
          url.href === start.href ? "index.html" : decodeURIComponent(url.pathname.slice(1))
        );
        if (asset) return new Response(asset);
      },
    },
  });
}

addEventListener("message", async function mount(event) {
  if (event.source !== parent || event.data?.kind !== "ams.assets/v1") return;
  removeEventListener("message", mount);
  const { assets, html } = event.data;
  const readPublic = window.__amsWebRead;
  delete window.__amsWebRead;
  let start;
  if (assets.has("ams-web-origin.json")) {
    try {
      const url = new URL(JSON.parse(await assets.get("ams-web-origin.json").text()).start);
      if (url.protocol === "https:") {
        start = url;
        assets.set("index.html", new Blob([html], { type: "text/html" }));
      }
    } catch {
      /* Ordinary bundles don't need a virtual website. */
    }
  }
  const urls = new Map();
  function path(value, base = "index.html") {
    if (!value || value.startsWith("#") || /^(?:[a-z]+:|\/\/)/i.test(value)) return;
    try {
      const url = new URL(value, new URL(base, "https://app.invalid/"));
      if (url.origin === "https://app.invalid") return decodeURIComponent(url.pathname.slice(1));
    } catch {
      /* Leave malformed references blocked by CSP. */
    }
  }
  function resolve(value, base) {
    const url = urls.get(path(value, base));
    return url ? url + (value.includes("#") ? value.slice(value.indexOf("#")) : "") : value;
  }
  function css(value, base) {
    return value.replace(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
      (_, quote, name) => 'url("' + resolve(name.trim(), base).replaceAll('"', "%22") + '")'
    );
  }
  for (const [name, blob] of assets) {
    if (blob.type !== "text/css") urls.set(name, URL.createObjectURL(blob));
  }
  for (const [name, blob] of assets) {
    if (blob.type === "text/css")
      urls.set(name, URL.createObjectURL(new Blob([css(await blob.text(), name)], { type: blob.type })));
  }
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (start) {
      const request = input instanceof Request ? input : undefined;
      if ((init?.method ?? request?.method ?? "GET").toUpperCase() !== "GET")
        throw TypeError("Only public file reads are available.");
      (init?.signal ?? request?.signal)?.throwIfAborted();
      const address = new URL(request?.url ?? String(input), start);
      if (address.origin !== start.origin || address.username || address.password)
        throw TypeError("Outside this web app.");
      const key = address.href === start.href ? "index.html" : decodeURIComponent(address.pathname.slice(1));
      const file = assets.get(key);
      const body = file ?? (await readPublic(address.href));
      return new Response(body);
    }
    const name = path(String(input));
    if (!assets.has(name)) return original(input, init);
    if (init?.method && init.method !== "GET") throw TypeError("App assets are read-only.");
    init?.signal?.throwIfAborted();
    return new Response(assets.get(name));
  };
  window.amsAsset = (value) => resolve(String(value), start?.pathname);
  if (start) installWebCache(start, assets);
  // Resolve dynamic game artwork and sounds in the same way as HTML tags.
  for (const element of [HTMLImageElement, HTMLMediaElement, HTMLSourceElement]) {
    const descriptor = Object.getOwnPropertyDescriptor(element.prototype, "src");
    if (descriptor?.configurable && descriptor.set)
      Object.defineProperty(element.prototype, "src", {
        ...descriptor,
        set(value) {
          descriptor.set.call(this, resolve(String(value)));
        },
      });
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const node of doc.querySelectorAll("[src],[poster],link[href],image[href]")) {
    for (const attr of ["src", "poster", "href"]) {
      if (node.hasAttribute(attr)) node.setAttribute(attr, resolve(node.getAttribute(attr)));
    }
  }
  for (const node of doc.querySelectorAll("style")) node.textContent = css(node.textContent);
  for (const node of doc.querySelectorAll("[style]"))
    node.setAttribute("style", css(node.getAttribute("style")));
  const scripts = Array.from(doc.scripts, (script) => {
    const marker = doc.createComment("app script");
    script.replaceWith(marker);
    return { marker, script };
  });
  for (const attr of doc.documentElement.attributes)
    document.documentElement.setAttribute(attr.name, attr.value);
  document.head.append(...doc.head.childNodes);
  document.body.replaceWith(doc.body);
  for (const { marker, script } of scripts) {
    const tag = document.createElement("script");
    for (const attr of script.attributes) tag.setAttribute(attr.name, attr.value);
    tag.textContent = script.textContent;
    if (tag.type === "module" || (tag.src && !tag.noModule && (!tag.type || /javascript/i.test(tag.type)))) {
      await new Promise((done) => {
        tag.addEventListener("load", done);
        tag.addEventListener("error", done);
        marker.replaceWith(tag);
      });
    } else marker.replaceWith(tag);
  }
  document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  window.dispatchEvent(new Event("load"));
});
