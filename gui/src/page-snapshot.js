// Runs inside the page's existing opaque sandbox. The SVG never leaves it.
// Render a static copy, without rerunning scripts or loading the app again.
addEventListener("message", async event => {
  const port = event.ports[0];
  if (event.source !== parent || event.data?.kind !== "ams.widget-snapshot/v1" || !port) return;
  try {
    const w = innerWidth, h = innerHeight;
    if (!w || !h || document.getElementsByTagName("*").length > 6000) return;
    const root = document.documentElement.cloneNode(true);
    root.querySelectorAll("script,meta,base,iframe,object,embed,video,audio,noscript").forEach(el => el.remove());
    root.querySelectorAll("input,textarea").forEach(el => {
      el.removeAttribute("value");
      el.textContent = "";
    });
    // HTML permits "--" in comments. The SVG decoder treats it as invalid XML.
    const comments = document.createNodeIterator(root, NodeFilter.SHOW_COMMENT);
    for (let comment; (comment = comments.nextNode());) comment.remove();
    root.style.minHeight = "100%";
    const links = document.querySelectorAll("link");
    root.querySelectorAll("link").forEach((link, i) => {
      const style = document.createElement("style");
      const rules = links[i].sheet?.cssRules;
      if (rules) style.textContent = Array.from(rules, rule => rule.cssText).join("\n");
      link.replaceWith(style);
    });
    const originals = document.querySelectorAll("canvas,img");
    root.querySelectorAll("canvas,img").forEach((node, i) => {
      const source = originals[i];
      if (source instanceof HTMLImageElement && !source.currentSrc.startsWith("blob:")) return;
      const canvas = document.createElement("canvas");
      if (!source.width || !source.height) return;
      const scale = Math.min(1, 640 / Math.max(source.width, source.height));
      canvas.width = Math.ceil(source.width * scale);
      canvas.height = Math.ceil(source.height * scale);
      canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
      const img = document.createElement("img");
      img.className = source.className;
      img.id = source.id;
      img.style.cssText = source.style.cssText;
      img.width = source.clientWidth;
      img.height = source.clientHeight;
      img.src = canvas.toDataURL();
      node.replaceWith(img);
    });
    const html = new XMLSerializer().serializeToString(root);
    if (html.length > 4_000_000) return;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h +
      '"><foreignObject x="' + -scrollX + '" y="' + -scrollY + '" width="' + w +
      '" height="' + (h + scrollY) + '">' + html + '</foreignObject></svg>';
    const image = new Image();
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await image.decode();
    const scale = Math.min(1, 480 / Math.max(w, h));
    const out = document.createElement("canvas");
    out.width = Math.round(w * scale);
    out.height = Math.round(h * scale);
    const ctx = out.getContext("2d");
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(image, 0, 0, out.width, out.height);
    const bitmap = await createImageBitmap(out);
    port.postMessage(bitmap, [bitmap]);
  } catch {
    // Unsupported or tainted artwork leaves the widget's regular icon in place.
    port.postMessage(null);
  } finally { port.close(); }
});
