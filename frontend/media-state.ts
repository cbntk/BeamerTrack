export interface MediaAsset {
  id: string;
  kind: "video" | "animation";
  rect: [number, number, number, number];
  mime: string;
  fps: number;
  frameCount: number;
  autoplay: boolean;
  loop: boolean;
  initialFrame: number;
}

export interface Selection { id: string; page: number; split: boolean }
export interface FrameClock { frame: number; at: number; playing: boolean }
export interface VideoClock { asset: string; seconds: number; at: number; playing: boolean }
export interface PlaybackState extends Selection {
  revision: number;
  video: VideoClock | null;
  animations: Record<string, FrameClock>;
}

// timeOrigin gives independent webviews a common origin, while performance.now
// keeps a running clip independent of wall-clock changes.
export const mediaNow = () => performance.timeOrigin + performance.now();

export function frameAt(asset: MediaAsset, state: FrameClock, now: number) {
  if (!state.playing) return state.frame;
  const ticks = Math.floor(Math.max(0, now - state.at) * asset.fps / 1000);
  const position = Math.max(0, state.frame) + ticks;
  return asset.loop ? position % asset.frameCount : Math.min(position, asset.frameCount - 1);
}

export function videoPosition(state: VideoClock, now: number, duration: number) {
  const advance = state.playing ? Math.max(0, now - state.at) / 1000 : 0;
  return Math.max(0, Math.min(Number.isFinite(duration) ? duration : Infinity, state.seconds + advance));
}

export function sameMediaPage(selection: Selection | null, other: Selection) {
  return selection?.id === other.id && selection.page === other.page && selection.split === other.split;
}

export function mediaRect(asset: MediaAsset, split: boolean) {
  const [left, top, right, bottom] = asset.rect;
  const factor = split ? 2 : 1;
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top
    || left * factor >= 1 || right <= 0 || top >= 1 || bottom <= 0) return null;
  return { left: left * factor, top, width: (right - left) * factor, height: bottom - top };
}
