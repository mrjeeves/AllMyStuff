import type { Failure, Policy } from "./security";

type Source = "screen" | "camera";
type Capture = { kind: Source; video: HTMLVideoElement; stream: MediaStream };

// Only a click in Security or its settings may acquire a source. Keep the
// browser's sharing indicator visible. The lock handler can only sample
// existing streams, never enumerate devices or trigger a permission prompt.
export class IncidentCameras {
  sources = $state.raw<Capture[]>([]);
  pending = $state(false);
  error = $state("");
  private generation = 0;
  missing(policy: Policy | null) {
    return (["screen", "camera"] as const).filter(
      (k) => policy?.[k] && !this.sources.some((s) => s.kind === k)
    );
  }
  stop(kind?: Source) {
    this.generation++;
    for (const s of this.sources)
      if (!kind || s.kind === kind) {
        s.stream.getTracks().forEach((track) => track.stop());
        s.video.srcObject = null;
      }
    this.sources = this.sources.filter((s) => kind && s.kind !== kind);
  }
  async enable(kind: Source) {
    const token = ++this.generation;
    this.error = "";
    this.pending = true;
    const attach = async (stream: MediaStream) => {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      const capture = { kind, video, stream };
      const end = () => {
        stream.getTracks().forEach((t) => t.stop());
        video.srcObject = null;
        this.sources = this.sources.filter((s) => s !== capture);
      };
      stream.getVideoTracks()[0].addEventListener("ended", end, { once: true });
      try {
        if (token !== this.generation) return end();
        await video.play();
        if (token !== this.generation) return end();
        this.sources = [...this.sources, capture];
      } catch (e) {
        end();
        throw e;
      }
    };
    try {
      const devices = navigator.mediaDevices;
      if (kind === "screen") {
        await attach(await devices.getDisplayMedia({ video: true, audio: false }));
      } else {
        const first = await devices.getUserMedia({ video: true, audio: false });
        await attach(first);
        const current = first.getVideoTracks()[0].getSettings().deviceId;
        if (current)
          for (const camera of await devices.enumerateDevices()) {
            if (token !== this.generation || this.sources.filter((s) => s.kind === kind).length >= 3) break;
            if (camera.kind !== "videoinput" || !camera.deviceId || camera.deviceId === current) continue;
            try {
              await attach(
                await devices.getUserMedia({ video: { deviceId: { exact: camera.deviceId } }, audio: false })
              );
            } catch {
              this.error = "Some cameras are unavailable.";
            }
          }
      }
    } catch {
      this.error = "Access unavailable. Check device permissions and try again.";
    } finally {
      this.pending = false;
    }
  }
  async sample(report: Failure, policy: Policy, key: string) {
    const local: { kind: Source; data: Blob }[] = [];
    const available = this.sources.filter(
      (s) =>
        policy[s.kind] &&
        s.video.readyState >= 2 &&
        s.stream.getVideoTracks().some((t) => t.readyState === "live" && t.enabled && !t.muted)
    );
    const labels: string[] = [];
    const canvas = document.createElement("canvas");
    for (const { kind, video } of available) {
      try {
        const draw = (limit: number) => {
          const scale = Math.min(1, limit / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
        };
        draw(1920);
        const data = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
        if (data) local.push({ kind, data });
        for (const width of [280, 192, 128, 96, 64, 40]) {
          draw(width);
          const image = canvas.toDataURL("image/jpeg", 0.5);
          if (image.startsWith("data:image/jpeg;") && image.length <= 5600 / available.length) {
            report.images.push(image);
            labels.push(kind);
            break;
          }
        }
      } catch {
        /* Source closed or protected. Still deliver the incident. */
      }
    }
    report.evidence = labels.length ? "Previews in order • " + labels.join(", ") : "No stills available";
    if (this.missing(policy).length) report.evidence += " · Unavailable " + this.missing(policy).join(", ");
    if (local.length)
      await evidence(key, { id: report.id, local }).catch(() => (report.evidence += " · Local save failed"));
  }
}

type Evidence = { id: string; local: { kind: Source; data: Blob }[] };
// The per-device ring uses the same 16 slots as the incident feed.
export function evidence(key: string, value?: Evidence) {
  return new Promise<Evidence | undefined>((resolve, reject) => {
    const req = indexedDB.open("ams.security.images.v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("frames");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("frames", value ? "readwrite" : "readonly");
      const store = tx.objectStore("frames");
      const action = value ? store.put(value, key) : store.get(key);
      tx.oncomplete = () => {
        db.close();
        resolve(value ?? action.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
