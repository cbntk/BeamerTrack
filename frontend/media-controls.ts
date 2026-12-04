import { formatTime } from "./clock";
import { tr, onLanguageChange } from "./i18n";

interface Commands {
  toggle(): void; stop(): void; seek(position: number): void;
  mute(): void; volume(level: number): void;
}
const glyphs = {
  play: '<path d="m8 5 11 7-11 7Z"/>', pause: '<path d="M8 5v14m8-14v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm12-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0 5 6m0-6-5 6"/>',
};
const image = (name: keyof typeof glyphs) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + glyphs[name] + '</svg>';

export class MediaControls {
  readonly bar = document.createElement("div");
  private play = document.createElement("button");
  private stop = document.createElement("button");
  private mute = document.createElement("button");
  private seek = document.createElement("input");
  private volume = document.createElement("input");
  private time = document.createElement("span");
  private active = false;
  private wantsPlay = false;
  private muted = false;

  constructor(host: HTMLElement, commands: Commands) {
    this.bar.className = "media-controls";
    this.bar.hidden = true;
    this.bar.setAttribute("role", "group");
    this.play.onclick = commands.toggle;
    this.stop.onclick = commands.stop;
    this.mute.onclick = commands.mute;
    this.stop.innerHTML = image("stop");
    for (const button of [this.play, this.stop, this.mute]) button.type = "button";
    this.seek.type = this.volume.type = "range";
    this.seek.min = "0"; this.seek.step = "0.05";
    this.seek.oninput = () => commands.seek(this.seek.valueAsNumber);
    this.volume.min = "0"; this.volume.max = "1"; this.volume.step = "0.01";
    this.volume.oninput = () => commands.volume(this.volume.valueAsNumber);
    this.bar.append(this.play, this.stop, this.seek, this.time, this.mute, this.volume);
    host.closest(".stage-well")?.after(this.bar);
    onLanguageChange(() => this.labels());
    this.labels();
  }

  private labels() {
    this.bar.setAttribute("aria-label", tr("Video controls"));
    for (const [node, label] of [
      [this.play, this.active && this.wantsPlay ? "Pause video" : "Play video"],
      [this.stop, "Stop video and show poster"], [this.seek, "Video position"],
      [this.mute, this.muted ? "Unmute video" : "Mute video"], [this.volume, "Video volume"],
    ] as const) {
      node.title = tr(label);
      node.setAttribute("aria-label", node.title);
    }
    this.play.innerHTML = image(this.wantsPlay ? "pause" : "play");
    this.mute.innerHTML = image(this.muted ? "muted" : "volume");
    this.mute.setAttribute("aria-pressed", String(this.muted));
  }

  update(available: boolean, video: HTMLVideoElement | undefined, playing: boolean, muted: boolean, volume: number) {
    this.bar.hidden = !available;
    const active = !!video;
    if (active !== this.active || playing !== this.wantsPlay || muted !== this.muted) {
      this.active = active; this.wantsPlay = playing; this.muted = muted;
      this.labels();
    }
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    const time = video?.currentTime ?? 0;
    this.stop.disabled = !video;
    this.seek.disabled = !duration;
    this.seek.max = String(duration || 1);
    this.seek.value = String(time);
    this.volume.value = String(volume);
    this.time.textContent = formatTime(time) + " / " + formatTime(duration);
  }
}
