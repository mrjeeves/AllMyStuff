/** Convert the webview's drawable CSS dimensions to its backing pixels. */
export function applicationBackingSize(width: number, height: number, density: number) {
  return [Math.round(width * density), Math.round(height * density)] as const;
}

/** Fit a decoded application frame to the drawable area in device pixels. */
export function fitApplicationFrame(
  width: number, height: number, sourceWidth: number, sourceHeight: number, density: number,
) {
  const [backingWidth, backingHeight] = applicationBackingSize(width, height, density);
  if (!backingWidth || !backingHeight || !sourceWidth || !sourceHeight) return null;
  let scale = Math.min(backingWidth / sourceWidth, backingHeight / sourceHeight);
  // The host can land a pixel or two short when fitting an even-sized frame.
  // Keep an exact backing-pixel multiple if it fits with only that small gap.
  const whole = Math.floor(scale);
  if (whole >= 1 && backingWidth - sourceWidth * whole < 2 * whole
      && backingHeight - sourceHeight * whole < 2 * whole) {
    scale = whole;
  }
  const frameWidth = Math.max(1, Math.round(sourceWidth * scale));
  const frameHeight = Math.max(1, Math.round(sourceHeight * scale));
  return {
    left: Math.floor((backingWidth - frameWidth) / 2),
    top: Math.floor((backingHeight - frameHeight) / 2),
    width: frameWidth,
    height: frameHeight,
  };
}

/** Send the latest drawable size throughout a drag, one request at a time. */
export function scheduleApplicationResize(
  resize: (width: number, height: number, scaleMilli: number) => Promise<unknown>,
  interval = 150,
) {
  let latest: [number, number, number] | undefined;
  let sent: [number, number, number] | undefined;
  let inFlight = false;
  let closed = false;
  let nextSend = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    if (closed || inFlight || timer !== undefined || !latest) return;
    if (latest[0] === sent?.[0] && latest[1] === sent[1] && latest[2] === sent[2]) {
      latest = undefined;
      return;
    }
    const wait = nextSend - performance.now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        flush();
      }, wait);
      return;
    }
    const size = latest;
    latest = undefined;
    inFlight = true;
    nextSend = performance.now() + interval;
    void resize(...size).then(
      () => { sent = size; },
      (error) => console.debug("Application window could not resize", error),
    ).finally(() => {
      inFlight = false;
      flush();
    });
  }

  return {
    update(width: number, height: number, density: number) {
      if (closed || width < 100 || height < 100) return;
      const backingDensity = Math.min(density, 8192 / Math.max(width, height));
      const [pixelsWide, pixelsHigh] = applicationBackingSize(width, height, backingDensity);
      latest = [pixelsWide, pixelsHigh, Math.round(density * 1000)];
      flush();
    },
    stop() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
