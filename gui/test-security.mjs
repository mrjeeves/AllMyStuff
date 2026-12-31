import assert from "node:assert/strict";

export async function checkSecurity(p) {
  const btn = (s) => p.getByRole("button", { name: s, exact: true }).first();
  const tap = async (s) => btn(s).click();
  const fill = (s, v) => p.getByLabel(s, { exact: true }).first().fill(v);
  const menu = await btn("Launcher menu").boundingBox();
  const add = await btn("Add device").boundingBox();
  assert.ok(menu.x >= add.x + add.width && Math.abs(menu.y - add.y) < 6);
  await tap("Devices");
  const claiming = p.locator(".device-claiming");
  await claiming.locator("summary").waitFor();
  assert.equal(await claiming.locator("details[open]").count(), 0);
  await p.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    app.backendConnected = true;
  });
  await claiming.locator("summary").click();
  await claiming.getByText("Ready to claim", { exact: false }).first().waitFor();
  await tap("Back");
  await tap("Launcher menu");
  await tap("Layouts");
  await tap("Save current layout");
  await p.getByPlaceholder("Studio", { exact: true }).fill("Travel");
  await tap("Save");
  await btn("Travel").waitFor();
  await p.reload();
  await tap("Launcher menu");
  await tap("Layouts");
  assert.equal(await btn("Travel").getAttribute("aria-pressed"), "true");
  await tap("Home");
  await tap("Security");
  await btn("Fleet PIN").waitFor();
  await fill("New PIN · 4–12 digits", "4826");
  await fill("Confirm PIN", "4826");
  const lockOption=p.getByLabel("Use the AMS lock screen");
  assert.equal(await lockOption.isChecked(),false);
  assert.equal(await p.getByLabel("Lock after AMS is idle").count(),0);
  await lockOption.check();

  assert.equal(await p.getByLabel("Lock after AMS is idle").inputValue(), "30");
  await p.evaluate(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  await tap("Continue to recovery file");
  await p.getByText("PIN not active yet").waitFor();
  const wait = p.waitForEvent("download");
  await tap("Download recovery file");
  const download = await wait;
  const file = await download.path();
  await p.locator(".security [role=status]").filter({ hasText: download.suggestedFilename() }).waitFor();
  assert.equal(await btn("Download recovery file").count(), 0);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("ams.apps.preview.v1") || "[]")
    .some(r => r.id === ":security/policy")), false);
  await p.locator(".security input[type=file]").setInputFiles({name:"wrong.json",mimeType:"application/json",buffer:Buffer.from("{}")});
  await p.getByText("Choose the recovery file you just saved.").waitFor();
  await p.locator(".security input[type=file]").setInputFiles(file);
  await p.getByText("PIN active. Recovery file verified.").waitFor();
  await p.getByText(/PIN active · Lock screen on · 30 min idle/).waitFor();
  await tap("Save settings");
  await p.getByText("Enter your current PIN.").waitFor();
  assert.equal(await p.locator("dialog.lock[open]").count(), 0);
  assert.ok(await p.getByLabel("Current PIN", { exact: true }).evaluate(input => input === document.activeElement));
  assert.equal(await p.getByLabel("Lock after AMS is idle").inputValue(), "30");
  await fill("Current PIN", "4826");
  await tap("Save settings");
  await p.getByText("Lock settings saved.").waitFor();
  const settings=async()=>{await tap("Screen, camera & PIN recovery");await p.getByLabel("Request camera access").waitFor()};
  await settings();
  assert.equal(await p.locator(".security.settings").getByLabel("Use the AMS lock screen").count(),0);
  assert.equal(await btn("Set Owner PIN").count(),0);
  await btn("Choose Fleet PIN file").waitFor();
  const recover=p.locator(".security.settings").getByLabel("Fleet PIN recovery file",{exact:true});
  await recover.setInputFiles({name:"wrong.json",mimeType:"application/json",buffer:Buffer.from("{}")});
  await p.getByText("Choose the current Fleet PIN recovery file.").waitFor();
  await recover.setInputFiles(file);
  await p.getByText(/File verified/).waitFor();
  await p.locator(".security.settings").getByRole("button",{name:"Cancel",exact:true}).click();
  await p.getByLabel("Request camera access").check();
  await p.getByLabel("Request screen access").check();
  await fill("Current PIN","4826");
  await tap("Save access requests");
  await p.getByText("Access requests saved.").waitFor();
  const backToSecurity=async()=>{
  await tap("Back");
  await p.getByRole("region", {name:"Settings",exact:true}).locator("section[aria-label]").first().waitFor();
  await tap("Back");
  await btn("Lock now").waitFor();
  };
  await backToSecurity();
  const openSecurity=async()=>{
    await p.locator(".security .gate input").fill("4826");
    await tap("Unlock Security");
    await p.locator(".security .gate").waitFor({state:"detached"});
  };
  assert.equal(await p.locator(".security article").count(),0);
  await openSecurity();
  const permission = await p.evaluate(async () => {
    const { deviceLock } = await import("/src/device-lock.svelte.ts");
    const { app } = await import("/src/store.svelte.ts");
    return [deviceLock.missing, app.localId];
  });
  assert.deepEqual(permission[0], ["screen", "camera"]);
  const second = await p.context().newPage();
  second.setDefaultTimeout(6000);
  await second.goto(p.url());
  await second.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    app.openTask("home");
  });
  await second.locator(".dock").waitFor();
  await second.waitForFunction(async () => {
    const { deviceLock } = await import("/src/device-lock.svelte.ts");
    return !!deviceLock.policy && !deviceLock.locked;
  });
  await second.locator("dialog.lock[open]").waitFor({ state: "hidden" });
  await second.locator(".alert-dot").waitFor();
  await p.bringToFront();
  await p.evaluate(() => {
    window.asked = 0;
    const stream = async () => {
      window.asked++;
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 220;
      const frame = canvas.getContext("2d");
      const render = () => {
        frame.fillStyle = "#503df4";
        frame.fillRect(0, 0, 360, 220);
      };
      render();
      const timer = setInterval(render, 150);
      const stream = canvas.captureStream(5);
      stream.oninactive = () => clearInterval(timer);
      return stream;
    };
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: stream,
        getDisplayMedia: stream,
        enumerateDevices: async () => [],
      },
    });
  });
  await settings();
  await tap("Allow camera");
  await btn("Stop camera").waitFor();
  await tap("Allow screen");
  await btn("Stop screen").waitFor();
  await backToSecurity();
  await tap("Lock now");
  await second.locator("dialog.lock[open]").waitFor();
  // A failure in a separate AMS window uses the sources already approved
  // in the main one, without requesting any permissions in either window.
  await second.getByLabel("Fleet PIN").fill("4827");
  await second.getByRole("button", { name: "Unlock", exact: true }).click();
  await p.waitForFunction(() =>
    JSON.parse(localStorage.getItem("ams.apps.preview.v1")).some((r) => r.value?.images?.length === 2)
  );
  assert.equal(await p.evaluate(() => window.asked), 2);
  // Miss the first unlock broadcast. When the storage update reaches the
  // popout it should ask the live window to confirm that exact session.
  await p.evaluate(() => {
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (data) {
      if (this.name.startsWith("ams.pin.v1.") && data?.session) {
        BroadcastChannel.prototype.postMessage = send;
        window.skippedUnlock = true;
        return;
      }
      send.call(this, data);
    };
  });
  await fill("Fleet PIN", "4826");
  await tap("Unlock");
  await second.locator("dialog.lock[open]").waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => window.skippedUnlock), true);
  // The popout can also unlock the main window without waiting for focus.
  // Simulate a webview that defers the storage event while in the background.
  await p.evaluate(() => {
    window.deferPinStorage = e => {
      if (e.key?.startsWith("ams.pin.v1.")) e.stopImmediatePropagation();
    };
    window.addEventListener("storage", window.deferPinStorage, true);
  });
  await tap("Lock now");
  await second.getByLabel("Fleet PIN").fill("4826");
  await second.getByRole("button", { name: "Unlock", exact: true }).click();
  await second.locator("dialog.lock[open]").waitFor({ state: "hidden" });
  await p.locator("dialog.lock[open]").waitFor({ state: "hidden", timeout: 3000 });
  await p.evaluate(() => {
    window.removeEventListener("storage", window.deferPinStorage, true);
    delete window.deferPinStorage;
  });
  await second.close();
  await openSecurity();
  await settings();
  await tap("Stop camera");
  await tap("Stop screen");
  await backToSecurity();
  await p.locator(".bell").click();
  const notification = p.locator(".flyout button.open").filter({ hasText: "Failed unlock" });
  await notification.first().waitFor();
  assert.equal(await notification.count(), 1);
  await notification.click();
  await p.locator(".security article img").first().waitFor();
  assert.equal(await p.locator(".security article img").count(), 2);
  await p.evaluate(() => {
    const k = Object.keys(localStorage).find((key) => key.startsWith("ams.pin.v1."));
    const idle = JSON.parse(localStorage.getItem(k));
    localStorage.setItem(k, JSON.stringify({ ...idle, active: Date.now() - 29 * 60000 }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await p.locator("dialog.lock[open]").count(), 0);
  await p.evaluate(() => {
    const k = Object.keys(localStorage).find((key) => key.startsWith("ams.pin.v1."));
    const idle = JSON.parse(localStorage.getItem(k));
    localStorage.setItem(k, JSON.stringify({ ...idle, active: Date.now() - 30 * 60000 }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const lock = p.locator("dialog.lock[open]");
  await lock.waitFor();
  for (let i = 0; i < 5; i++) {
    await fill("Fleet PIN", "4827");
    await tap("Unlock");
    await p.waitForFunction(
      (n) =>
        JSON.parse(localStorage.getItem("ams.apps.preview.v1")).filter((r) =>
          r.id.startsWith(":security/failure")
        ).length === n,
      i + 2
    );
  }
  await lock.getByText(/Try again in/).waitFor();
  await p.reload();
  await lock.getByText(/Try again in/).waitFor();
  await lock.locator("input[type=file]").setInputFiles(file);
  await lock.waitFor({ state: "hidden" });
  await p.evaluate(async () => {
    const { app } = await import("/src/store.svelte.ts");
    app.openTask("security");
  });
  await openSecurity();
  await p.locator(".report").first().click();
  await p
    .getByText(/No stills available/)
    .first()
    .waitFor();
  assert.equal(await p.locator(".report").count(), 6);
  // With no other window open, a saved "unlocked" attempt cannot reopen AMS.
  await p.reload();
  await lock.waitFor();
  await fill("Fleet PIN", "4826");
  await tap("Unlock");
  await lock.waitFor({ state: "hidden" });
  // A full origin must not prevent Lock now, even if persisting fails.
  const denied = await p.evaluate(async () => {
    const { deviceLock } = await import("/src/device-lock.svelte.ts");
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("ams.pin.v1.")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
    try {
      deviceLock.lock();
      window.dispatchEvent(new Event("focus"));
      return await deviceLock.authenticate("4826").then(() => "unlocked", error => error.message);
    } finally {
      Storage.prototype.setItem = write;
    }
  });
  assert.match(denied, /free up space/);
  await lock.waitFor();
  await fill("Fleet PIN", "4826");
  await tap("Unlock");
  await lock.waitFor({ state: "hidden" });
}
