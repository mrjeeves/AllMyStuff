import { preparePhoto } from "./app-layout";

export const movieLimit = 64 * 1024 * 1024;
export type Movie = {movie:Blob; photo:string};

function silentVideo() {
  const video = document.createElement("video");
  video.muted = video.defaultMuted = video.playsInline = true;
  video.volume = 0;
  video.disablePictureInPicture = video.disableRemotePlayback = true;
  video.setAttribute("aria-hidden","true");
  return video;
}
function release(video: HTMLVideoElement) {
  video.pause();
  URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  video.load();
}

// Decode a real frame before replacing the current wallpaper. Only this
// resized poster travels with the layout when a file is picked locally.
export async function prepareMovie(movie: Blob, signal?: AbortSignal): Promise<Movie> {
  if (movie.size > movieLimit) throw Error("Choose a movie up to 64 MiB.");
  const magic = String.fromCharCode(...new Uint8Array(await movie.slice(0,12).arrayBuffer()));
  if (!(movie.type === "video/mp4" && magic.slice(4,8)==="ftyp" ||
        movie.type === "video/webm" && magic.startsWith("\x1a\x45\xdf\xa3")))
    throw Error("Choose a WebM or MP4 movie.");
  const video = silentVideo();
  const failed = () => rejectFrame?.(Error("This device couldn’t play the movie."));
  let rejectFrame: ((error: Error)=>void) | undefined;
  const timer = setTimeout(failed,10000);
  try {
    signal?.throwIfAborted();
    signal?.addEventListener("abort",failed,{once:true});
    await new Promise<void>((resolve,reject)=>{
      rejectFrame = reject;
      video.onerror = failed;
      video.onloadeddata = ()=>resolve();
      video.preload = "auto";
      video.src = URL.createObjectURL(movie);
    });
    const canvas = document.createElement("canvas");
    const scale = Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
    canvas.width = Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height = Math.max(1,Math.round(video.videoHeight*scale));
    const context = canvas.getContext("2d");
    if (!context || !video.videoWidth) throw Error("No video frame available.");
    context.drawImage(video,0,0,canvas.width,canvas.height);
    const blob = await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg"));
    if (!blob) throw Error("Couldn’t create a movie preview.");
    const poster = await preparePhoto(new File([blob],"poster.jpg",{type:blob.type}));
    if (!("photo" in poster)) throw Error("Couldn’t resize the movie preview.");
    return {movie, photo:poster.photo};
  } finally {
    signal?.removeEventListener("abort",failed);
    clearTimeout(timer);
    video.onloadeddata = video.onerror = null;
    release(video);
  }
}

// Store the selected file under an opaque ID, never a path or a file URL.
export async function localMovie(id:string, value?:Blob|null):Promise<Blob|undefined> {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const req = indexedDB.open("ams.wallpaper.movies",1);
    req.onupgradeneeded = ()=>req.result.createObjectStore("clips");
    req.onsuccess = ()=>resolve(req.result);
    req.onerror = ()=>reject(req.error);
  });
  try {
    return await new Promise<Blob|undefined>((resolve,reject)=>{
      const tx = db.transaction("clips",value===undefined ? "readonly" : "readwrite");
      const clips = tx.objectStore("clips");
      const result = value===undefined ? clips.get(id) : value ? clips.put(value,id) : clips.delete(id);
      tx.oncomplete = ()=>resolve(result.result instanceof Blob ? result.result : undefined);
      tx.onabort = ()=>reject(tx.error ?? Error("Couldn’t save the movie on this device."));
    });
  } finally { db.close(); }
}

// Budget decoded pixels, not compressed file size. Leave longer or high-cost
// clips on the platform video path instead of filling memory with frames.
export function loopPlan(width:number,height:number,seconds:number,small:boolean,motionStart=0) {
  if (!(seconds > 0 && seconds <= 15 && width > 0 && height > 0)) return;
  // Store only moving pixels. Slow water can take every second frame
  // of its 24 fps source, leaving room for a sharper reflection.
  if (!(motionStart >= 0 && motionStart < 1)) return;
  const top = Math.round(height*motionStart);
  const movingHeight = height-top;
  if (movingHeight < 1) return;
  const frames = Math.ceil(seconds * (small || top > 0 ? 12 : 18));
  const bytes = (small ? 36 : 96) * 1024 * 1024;
  const scale = Math.min(1,Math.sqrt(bytes/(width*movingHeight*4*frames)));
  const w = Math.floor(width*scale), h = Math.floor(movingHeight*scale);
  // Judge sharpness at the full frame's scale. A shoreline strip can be
  // shorter than 160px even when it covers a phone preview at full detail.
  if (!h || Math.min(w,Math.floor(height*scale)) < Math.min(width,height,small ? 160 : 216)) return;
  return {width:w,height:h,frames,top};
}

// Keep detail on narrow screens. With cover fitting, the phone can see
// less than a third of a wide movie. Spend its cache on the visible strip.
export function cacheWidth(width:number, height:number, portrait:boolean) {
  return portrait ? Math.min(width,Math.ceil(.8*height)) : width;
}

export function playWallpaper(root: HTMLElement, movie: Blob, portrait=false, motionStart=0) {
  const video = silentVideo();
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const small = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  const canvas = document.createElement("canvas");
  let plan: ReturnType<typeof loopPlan>;
  const frames: {time:number; image:ImageBitmap}[] = [];
  let buffer: OffscreenCanvas | undefined;
  let timer = 0, callback = 0, elapsed = 0, started = 0, duration = 0;
  let visible = false, disposed = false, released = false, playing = false;
  let focused = document.hasFocus();
  function focus() { focused=true; update(); }
  function blur() { focused=false; update(); }
  function stopDecoder() {
    if (released) return;
    released = true;
    if (callback) video.cancelVideoFrameCallback(callback);
    video.onended = video.onerror = video.onloadedmetadata = null;
    release(video);
    video.remove();
    buffer = undefined;
  }
  function clearFrames() {
    for (const frame of frames) frame.image.close();
    frames.length = 0;
    buffer = undefined;
  }
  function replay() {
    if (!playing || disposed) return;
    const time = (performance.now()-started)%duration;
    let index = 0;
    while (index+1 < frames.length && frames[index+1].time<=time) index++;
    canvas.getContext("2d")!.drawImage(frames[index].image,0,0);
    const next = frames[index+1]?.time ?? duration;
    timer = window.setTimeout(replay,Math.max(1,Math.ceil(next-time)));
  }
  function update() {
    if (disposed) return;
    const active = visible && focused && !document.hidden && !motion.matches &&
      (!document.fullscreenElement || document.fullscreenElement.contains(root)) &&
      (!released || frames.length>0);
    root.hidden = motion.matches;
    root.dataset.playback = motion.matches ? "still" : !active ? "paused" : released ? "cache" : "video";
    if (active===playing) return;
    playing = active;
    if (!playing) {
      clearTimeout(timer);
      if (!released) video.pause();
      else elapsed = performance.now()-started;
    } else if (released) {
      started = performance.now()-elapsed;
      replay();
    } else {
      if (!video.src) video.src = URL.createObjectURL(movie);
      void video.play().catch(error=>{
        if (playing && !released && error?.name!=="AbortError") {
          playing=false;
          root.dataset.playback="still";
        }
      });
    }
  }
  function nativeLoop() {
    clearFrames();
    video.loop = true;
  }
  video.onloadedmetadata = ()=>{
    const sourceWidth = cacheWidth(video.videoWidth,video.videoHeight,portrait);
    const left = (video.videoWidth-sourceWidth)/2;
    plan = loopPlan(sourceWidth, video.videoHeight, video.duration,small,motionStart);
    if (!plan || !video.requestVideoFrameCallback || typeof OffscreenCanvas==="undefined") return nativeLoop();
    const {width,height,frames:limit,top} = plan;
    duration = video.duration*1000;
    try {
      buffer = new OffscreenCanvas(width,height);
      const context = buffer.getContext("2d",{alpha:false});
      if (!context || !canvas.getContext("2d")) return nativeLoop();
      // Filter once during downsampling, particularly around bright glass edges.
      context.imageSmoothingQuality = "high";
      const capture: VideoFrameRequestCallback = (_,metadata) => {
        if (released || !buffer) return;
        const time = metadata.mediaTime*1000;
        // Tolerate timestamps rounded slightly below a sample boundary.
        if (time + 1 >= frames.length*duration/limit) {
          try {
            context.drawImage(video,left,top,sourceWidth,video.videoHeight-top,0,0,width,height);
            frames.push({time,image:buffer.transferToImageBitmap()});
          } catch { return nativeLoop(); }
        }
        if (frames.length<limit) callback = video.requestVideoFrameCallback(capture);
      };
      callback = video.requestVideoFrameCallback(capture);
    } catch { nativeLoop(); }
  };
  video.onended = ()=>{
    if (!plan || frames.length<2 || frames[0].time>200 || frames.at(-1)!.time<duration*.7) {
      nativeLoop();
      video.currentTime = 0;
      playing = false;
      update();
      return;
    }
    canvas.width = plan.width;
    canvas.height = plan.height;
    root.append(canvas);
    stopDecoder();
    playing = false;
    update();
  };
  video.onerror = ()=>{ clearFrames(); stopDecoder(); update(); };
  root.append(video);
  const observer = new IntersectionObserver(entries=>{visible=entries[entries.length-1].isIntersecting;update()});
  observer.observe(root);
  window.addEventListener("focus",focus);
  window.addEventListener("blur",blur);
  document.addEventListener("visibilitychange",update);
  document.addEventListener("fullscreenchange",update);
  motion.addEventListener("change",update);
  update();
  return ()=>{
    disposed = true;
    clearTimeout(timer);
    observer.disconnect();
    motion.removeEventListener("change",update);
    window.removeEventListener("focus",focus);
    window.removeEventListener("blur",blur);
    document.removeEventListener("visibilitychange",update);
    document.removeEventListener("fullscreenchange",update);
    stopDecoder();
    clearFrames();
    canvas.remove();
  };
}
