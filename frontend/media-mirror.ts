import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { MediaScene } from "./media-scene";
import { InlineVideo } from "./media-video";
import { mediaNow, sameMediaPage, videoPosition, type MediaAsset, type PlaybackState, type Selection } from "./media-state";
import "./media.css";

export function mirrorMedia(host: HTMLElement, report: (reason: unknown) => void) {
  let selection: Selection | null = null;
  let state: PlaybackState | null = null;
  let current: { id: string; player: InlineVideo } | null = null;
  let revision = -1;
  let failed: string | null = null;
  const scene = new MediaScene(host, true, asset => {
    if (selection) void emitTo("main", "media-click", { ...selection, asset: asset.id }).catch(report);
  }, report);

  function stop() {
    current?.player.dispose();
    current = null;
  }

  function synchronize() {
    const target = state?.video;
    if (!target || !current || target.asset !== current.id) return;
    const player = current.player;
    const video = player.element;
    if (video.readyState < 1) return;
    const position = videoPosition(target, mediaNow(), video.duration);
    const tolerance = target.playing ? 0.18 : 0.035;
    if (Math.abs(video.currentTime - position) > tolerance && !video.seeking) video.currentTime = position;
    if (!target.playing) {
      if (!video.paused) video.pause();
    } else if (video.paused && (!Number.isFinite(video.duration) || position < video.duration)) {
      player.play();
    }
  }

  function apply() {
    if (!state || !selection) return;
    scene.updateAnimations(state.animations);
    const target = state.video;
    if (!target) { stop(); failed = null; return; }
    if (current?.id !== target.asset) {
      stop();
      const region = scene.regions.get(target.asset);
      if (!region || failed === target.asset || region.asset.kind !== "video") return;
      const player: InlineVideo = new InlineVideo(region.image, selection, region.asset, true, event => {
        if (current?.player === player && ["loadedmetadata", "loadeddata", "seeked"].includes(event)) synchronize();
      }, reason => {
        if (current?.player !== player) return;
        failed = region.asset.id;
        stop();
        report(reason);
      });
      current = { id: target.asset, player };
    }
    synchronize();
  }

  function clear() {
    stop();
    scene.clear();
    failed = null;
    selection = state = null;
  }

  function select(next: Selection | null) {
    if (next && sameMediaPage(selection, next)) return;
    clear();
    if (!next) return;
    selection = next;
    void invoke<MediaAsset[]>("page_media", { id: next.id, page: next.page }).then(assets => {
      if (selection !== next) return;
      scene.show(assets, next);
      apply();
    }).catch(reason => { if (selection === next) report(reason); });
    void emitTo("main", "media-request", next).catch(report);
  }

  async function start() {
    await listen<PlaybackState>("media-state", ({ payload }) => {
      if (!sameMediaPage(selection, payload) || payload.revision <= revision) return;
      revision = payload.revision;
      state = payload;
      apply();
    });
  }
  return { start, select };
}
