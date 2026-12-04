import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, emitTo } from "@tauri-apps/api/event";
import { MediaScene } from "./media-scene";
import { MediaControls } from "./media-controls";
import { InlineVideo } from "./media-video";
import { frameAt, mediaNow, sameMediaPage, type FrameClock, type Selection, type PlaybackState, type MediaAsset } from "./media-state";
import type { Pdf } from "./pdf";
import "./media.css";

export function createMedia(host: HTMLElement, report: (reason: unknown) => void) {
  let selection: Selection | null = null;
  let assets: MediaAsset[] = [];
  let active: { asset: MediaAsset; player: InlineVideo } | undefined;
  let clocks: Record<string, FrameClock> = {};
  let wanted = false, advancing = false, black = false, audience = false;
  let volume = 0.8, muted = false, revision = 0, lastSent = 0;
  const scene = new MediaScene(host, false, activate, report);
  const controls = new MediaControls(host, {
    toggle: () => playOrToggle(true), stop,
    seek: seconds => {
      const video = active?.player.element;
      if (video && Number.isFinite(video.duration)) {
        video.currentTime = Math.min(video.duration, Math.max(0, seconds));
        update();
      }
    },
    mute: () => {
      muted = !muted;
      if (active) active.player.element.muted = muted;
      update();
    },
    volume: value => {
      volume = value;
      if (active) active.player.element.volume = volume;
      update();
    },
  });

  function update(publish = true) {
    controls.update(!black && assets.some(a => a.kind === "video" && scene.regions.has(a.id)), active?.player.element, wanted, muted, volume);
    if (!publish || !selection || !audience) return;
    const now = mediaNow();
    lastSent = now;
    const video = active?.player.element;
    const state: PlaybackState = {
      ...selection, revision: ++revision, animations: clocks,
      video: active && video && video.readyState >= 1 ? {
        asset: active.asset.id, seconds: video.currentTime, at: now,
        playing: wanted && advancing && !video.paused && !video.ended && !video.seeking,
      } : null,
    };
    void emitTo("audience", "media-state", state).catch(report);
  }

  function stop() {
    active?.player.dispose();
    active = undefined;
    wanted = advancing = false;
    update();
  }

  function pause() {
    wanted = advancing = false;
    active?.player.element.pause();
    update();
  }

  function toggleCurrent() {
    if (!active) return;
    if (wanted) { pause(); return; }
    wanted = true;
    const video = active.player.element;
    if (video.ended) video.currentTime = 0;
    active.player.play();
    update();
  }

  function activate(asset: MediaAsset) {
    if (!selection || black) return;
    if (asset.kind === "animation") {
      const previous = clocks[asset.id];
      if (!previous) return;
      const at = mediaNow();
      let frame = frameAt(asset, previous, at);
      const ended = !asset.loop && frame === asset.frameCount - 1;
      const playing = !previous.playing || ended;
      if (playing && (ended || frame < 0)) frame = 0;
      clocks[asset.id] = { frame, at, playing };
      scene.updateAnimations(clocks);
      update();
      return;
    }
    if (active?.asset.id === asset.id) { toggleCurrent(); return; }
    const area = scene.regions.get(asset.id)?.image;
    if (!area) return;
    stop();
    wanted = true;
    const player: InlineVideo = new InlineVideo(area, selection, asset, muted, event => {
      if (active?.player !== player) return;
      if (event === "source" && wanted) player.play();
      if (event === "playing") advancing = true;
      if (["pause", "ended", "seeking", "waiting"].includes(event)) advancing = false;
      if (event === "ended") wanted = false;
      if (event === "seeked") advancing = !player.element.paused && wanted;
      update(event !== "timeupdate" || mediaNow() - lastSent >= 700);
    }, reason => {
      if (active?.player !== player) return;
      stop();
      report(reason);
    });
    active = { asset, player };
    player.element.volume = volume;
    update();
  }

  function playOrToggle(first = false) {
    if (black) return false;
    if (active) { toggleCurrent(); return true; }
    const asset = first ? assets.find(a => a.kind === "video" && scene.regions.has(a.id)) : undefined;
    if (asset) { activate(asset); return true; }
    return false;
  }

  function prepareScene() {
    if (!selection || black) return;
    scene.show(assets, selection);
    const now = mediaNow();
    clocks = {};
    for (const a of assets) if (a.kind === "animation" && scene.regions.has(a.id)) {
      const frame = a.autoplay && (a.initialFrame < 0 || a.initialFrame >= a.frameCount - 1) ? 0 : a.initialFrame;
      clocks[a.id] = { frame, playing: a.autoplay, at: now };
    }
    scene.updateAnimations(clocks);
    update();
  }

  function clear() {
    assets = [];
    clocks = {};
    stop();
    scene.clear();
    selection = null;
  }

  function show(_pdf: Pdf, id: string, page: number, split: boolean) {
    const next = { id, page, split };
    if (sameMediaPage(selection, next)) return;
    clear();
    selection = next;
    void invoke<MediaAsset[]>("page_media", { id, page }).then(items => {
      if (selection !== next) return;
      assets = items;
      prepareScene();
    }).catch(reason => { if (selection === next) report(reason); });
  }

  function setBlack(value: boolean) {
    if (black === value) return;
    black = value;
    if (black) { clocks = {}; stop(); scene.clear(); }
    else prepareScene();
  }

  if (isTauri()) {
    void Promise.all([
      listen<Selection>("media-request", ({ payload }) => {
        if (selection && sameMediaPage(selection, payload)) { audience = true; update(); }
      }),
      listen<boolean>("audience-open", ({ payload }) => { audience = payload; if (payload) update(); }),
      listen<Selection & { asset: string }>("media-click", ({ payload }) => {
        if (!sameMediaPage(selection, payload)) return;
        const asset = assets.find(a => a.id === payload.asset);
        if (asset) activate(asset);
      }),
    ]).catch(report);
  }
  return { show, clear, playOrToggle, pause, stop, setBlack };
}
