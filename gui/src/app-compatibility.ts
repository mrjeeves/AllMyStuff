import { readLink, type Definition } from "./fleet-apps";

// This describes the author's requirements, independent of the current
// device's grants, online state and launch preferences. Never probe a host
// or create a mapping just to show a preview.
export type Compatibility = {
  fixAt?: "Source" | "Launch";
  level: "both" | "desktop" | "port" | "check" | "conflict";
  title: string;
  reason: string;
  details: string[];
};
export function compatibility(
  { view, client, setup }: Pick<Definition, "view" | "client" | "setup">,
  scheme?: string,
  shortcut = false
): Compatibility {
  const drives = setup?.drives.filter((d) => !d.optional) ?? [];
  const services = setup?.services.filter((s) => !s.optional) ?? [];
  const action = setup?.launch ?? "client";
  const web = client?.kind === "browser" || !!client?.alternative;
  const primary = !!client?.server || view === "service";
  const details: string[] = [];
  const result = (
    level: Compatibility["level"],
    title: string,
    reason: string,
    fixAt?: Compatibility["fixAt"]
  ): Compatibility => ({
    ...(fixAt ? { fixAt } : {}),
    level,
    title,
    reason,
    details,
  });
  const names = (rows: { name: string }[]) => new Intl.ListFormat("en").format(rows.map((d) => d.name));
  const companion = setup?.apps.find((c) => !c.optional && setup.link && readLink(setup.link, c.app))?.app;
  const computer: string[] = [];
  const ports: string[] = [];
  if (client?.hardware)
    details.push("Check for " + client.hardware + " before use. AMS doesn’t detect hardware.");
  if (client?.desktopOnly) {
    computer.push("Set by the author");
    details.push("This app is limited to computers in Device requirements.");
  }
  if (action === "link") {
    if (companion?.client?.kind === "binary" || companion?.client?.desktopOnly) {
      computer.push("Desktop companion");
      details.push(companion.name + " needs a computer to open this link.");
    } else if (!companion)
      details.push("Choose a link in a required companion to check which device can open it.");
  } else if (client && !web) {
    computer.push("Desktop program");
    details.push(
      "Phones can’t launch a desktop program. " +
        (client.server
          ? "A web version needs its own web interface on the same service."
          : "For phone access, choose a website that provides the same features.")
    );
  }
  if (drives.length) {
    computer.push(drives.length === 1 ? "1 required drive" : drives.length + " required drives");
    details.push(
      "Phones can’t mount " + names(drives) + ". Mark drives optional only if the app can run without them."
    );
  } else if (setup?.drives.length)
    details.push("Phones skip optional drive mappings. The app must work without them.");
  if (shortcut)
    details.push("A Files shortcut lets people find the shared folder without requiring a mounted drive.");
  if (services.length) {
    ports.push(services.length === 1 ? "Extra service" : services.length + " extra services");
    details.push(
      "The phone web app can’t map " + names(services) + ". Let the server make that connection if possible."
    );
  } else if (setup?.services.length) details.push("The phone web app skips optional local connections.");
  if (action === "manual")
    details.push("People open the client themselves. Switching apps may interrupt a phone connection.");
  if (action === "service" && scheme !== undefined && scheme !== "http")
    return result(
      "conflict",
      "Change launch method",
      "Server suggestions need HTTP. Pick another launch method or an HTTP service.",
      "Launch"
    );
  if (client?.server && web && scheme !== undefined && scheme !== "http" && scheme !== "https")
    return result(
      "conflict",
      "No web interface",
      client.kind === "binary"
        ? "Turn off “Also offer a web version” or choose an HTTP or HTTPS service."
        : "Choose an HTTP or HTTPS service, or switch to a desktop program.",
      "Source"
    );
  if (primary) {
    if (!web) ports.push("Service mapping");
    else if (client?.liveService) {
      ports.push("Live fleet service");
      details.push(
        "The phone web app can’t keep a private WebSocket or API connection open. Use a web address the phone can reach or provide a self-contained page."
      );
    } else if (client?.external) {
      ports.push("External browser");
      details.push(
        "A private service opened outside AMS needs a local port. Turn off external browsing for a compatible self-contained page."
      );
    } else if (scheme === "https") {
      ports.push("Private HTTPS service");
      details.push("The phone web app can open a normal HTTPS website. It can’t map this private HTTPS service.");
    } else {
      details.push(
        scheme === "http"
          ? "The phone web app needs one page that works without further requests. The response must fit in 256 KiB and include the matching X-AMS-App header."
          : "Choose an HTTP service that can return a self-contained page for the phone web app."
      );
    }
  }
  if (ports.length && !computer.length)
    details.push("Use desktop AMS for local ports. The phone web app can’t open them.");
  if (computer.length) return result("desktop", "Computer required", computer.join(" · "));
  if (ports.length) return result("port", "Local port required", ports.join(" · "));
  if (client?.hardware) return result("check", "Check hardware", client.hardware);
  if (primary && web)
    return result(
      "check",
      "Check phone support",
      scheme === "http" ? "Needs a self-contained page" : "Check the server’s web interface"
    );
  if (action === "link" && !companion) return result("check", "Check companion", "Choose a companion link");
  if (action === "manual") return result("check", "Check the client", "People open it manually");
  if (setup?.drives.length || setup?.services.length)
    return result("both", "Phones and computers", "The phone web app skips optional mappings");
  return result(
    "both",
    "Phones and computers",
    action === "link"
      ? "Opens a companion link"
      : client
        ? client.external
          ? "Opens in a browser"
          : "Opens a website"
        : "Opens in AMS"
  );
}
