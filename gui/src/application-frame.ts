/** Fit a decoded application frame to the drawable area in device pixels. */
export function fitApplicationFrame(
  width: number, height: number, sourceWidth: number, sourceHeight: number, density: number,
) {
  const backingWidth = Math.floor(width * density);
  const backingHeight = Math.floor(height * density);
  if (!backingWidth || !backingHeight || !sourceWidth || !sourceHeight) return null;
  let scale = Math.min(backingWidth / sourceWidth, backingHeight / sourceHeight);
  // The host can land a pixel or two short when fitting an even-sized frame.
  // Keep an exact backing-pixel multiple if it fits with only that small gap.
  const whole = Math.floor(scale);
  if (whole >= 1 && backingWidth - sourceWidth * whole < 2 * density
      && backingHeight - sourceHeight * whole < 2 * density) {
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
