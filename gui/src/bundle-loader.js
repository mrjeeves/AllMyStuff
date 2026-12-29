// Injected as text into the opaque sandbox only. Never parse an app's markup
// or create object URLs for its scripts in the privileged AMS document.
addEventListener("message", async function mount(event) {
  if (event.source !== parent || event.data?.kind !== "ams.assets/v1") return;
  removeEventListener("message", mount);
  const { assets, html } = event.data;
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
      (_, quote, name) => 'url("' + resolve(name.trim(), base).replaceAll('"', "%22") + '")',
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
    const name = path(String(input));
    if (!assets.has(name)) return original(input, init);
    if (init?.method && init.method !== "GET") throw TypeError("App assets are read-only.");
    init?.signal?.throwIfAborted();
    return new Response(assets.get(name));
  };
  window.amsAsset = (value) => resolve(String(value));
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
  for (const node of doc.querySelectorAll("[style]")) node.setAttribute("style", css(node.getAttribute("style")));
  // doc.scripts is live. Snapshot it before replacing any nodes or the next
  // script slides into the current index and is skipped on every iteration.
  const scripts = Array.from(doc.scripts).map((script) => {
    const marker = doc.createComment("app script");
    script.replaceWith(marker);
    return { marker, script };
  });
  for (const attr of doc.documentElement.attributes) document.documentElement.setAttribute(attr.name, attr.value);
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
