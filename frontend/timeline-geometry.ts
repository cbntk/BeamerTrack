export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function timelineFraction(x: number, width: number) {
  return clamp((x - 1) / Math.max(1, width - 2), 0, 1);
}

export function previewBand(y: number, active: boolean) {
  return active ? y >= 0 && y <= 40 : y >= 8 && y <= 25;
}

export function markerHit(x: number, y: number, width: number, progress: number) {
  return y >= 0 && y <= 57 && Math.abs(x - (1 + clamp(progress, 0, 1) * Math.max(1, width - 2))) <= 6;
}

export function weightedPageAt(x: number, width: number, cumulative: number[]) {
  const target = timelineFraction(x, width) * (cumulative.at(-1) ?? 0);
  let low = 0;
  let high = cumulative.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (target <= cumulative[middle]) high = middle;
    else low = middle + 1;
  }
  return low + 1;
}

export function previewBounds(
  anchor: number, barTop: number, width: number, ratio: number, viewportWidth: number, viewportHeight: number,
) {
  const inset = 4;
  const chromeHeight = 32;
  const availableHeight = Math.max(1, viewportHeight - 2 * inset - chromeHeight);
  const imageWidth = Math.max(1, Math.min(clamp(width, 120, 800), viewportWidth - 2 * inset - 12, availableHeight * ratio));
  const imageHeight = Math.floor(imageWidth / ratio);
  const outerWidth = imageWidth + 12;
  return {
    left: clamp(anchor - outerWidth / 2, inset, viewportWidth - outerWidth - inset),
    top: clamp(barTop - imageHeight - chromeHeight, inset, viewportHeight - imageHeight - chromeHeight - inset),
    imageWidth, imageHeight,
  };
}
