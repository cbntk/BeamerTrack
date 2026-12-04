import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";
import type { MediaAsset, Selection } from "./media-state";

export class InlineVideo {
  readonly element = document.createElement("video");
  private url = "";
  private disposed = false;

  constructor(area: HTMLElement, selection: Selection, asset: MediaAsset, muted: boolean,
    readonly notify: (event: string) => void, readonly error: (reason: unknown) => void) {
    const video = this.element;
    video.playsInline = true;
    video.preload = "auto";
    video.muted = muted;
    video.disablePictureInPicture = true;
    video.hidden = true;
    for (const name of ["loadedmetadata", "loadeddata", "playing", "pause", "ended", "seeking", "seeked", "waiting", "timeupdate", "durationchange"]) {
      video.addEventListener(name, () => {
        if (this.disposed) return;
        if (name === "loadeddata") video.hidden = false;
        this.notify(name);
      });
    }
    video.onerror = () => {
      if (!this.disposed) this.error(tr("The video could not be played:\n{error}", {
        error: video.error?.message || tr("This video format is not supported by the system."),
      }));
    };
    area.append(video);
    void invoke<ArrayBuffer>("media_bytes", { id: selection.id, page: selection.page, assetId: asset.id })
      .then(bytes => {
        if (this.disposed) return;
        this.url = URL.createObjectURL(new Blob([bytes], { type: asset.mime || "video/mp4" }));
        video.src = this.url;
        video.load();
        this.notify("source");
      }).catch(reason => { if (!this.disposed) this.error(reason); });
  }

  play() {
    if (!this.url || this.disposed) return;
    void this.element.play().catch(reason => {
      if (!this.disposed && reason?.name !== "AbortError") this.error(reason);
    });
  }

  dispose() {
    this.disposed = true;
    this.element.pause();
    this.element.removeAttribute("src");
    this.element.load();
    this.element.remove();
    if (this.url) URL.revokeObjectURL(this.url);
  }
}
