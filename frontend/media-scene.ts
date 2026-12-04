import { FramePlayer } from "./media-animation";
import { mediaRect, type FrameClock, type MediaAsset, type Selection } from "./media-state";
import { tr } from "./i18n";

interface Region { asset: MediaAsset; image: HTMLDivElement; frame?: FramePlayer }

export class MediaScene {
  private readonly layer = document.createElement("div");
  readonly regions = new Map<string, Region>();

  constructor(private readonly host: HTMLElement, private readonly audience: boolean,
    private readonly click: (asset: MediaAsset) => void, private readonly error: (reason: unknown) => void) {
    this.layer.className = "media-overlay";
    this.layer.hidden = true;
    host.after(this.layer);
    new MutationObserver(() => this.align()).observe(host, { childList: true });
    new ResizeObserver(() => this.align()).observe(host);
  }

  private align() {
    const canvas = this.host.querySelector("canvas");
    const parent = this.layer.parentElement;
    if (!canvas || !parent || !this.regions.size) { this.layer.hidden = true; return; }
    const box = canvas.getBoundingClientRect(), origin = parent.getBoundingClientRect();
    Object.assign(this.layer.style, {
      left: box.left - origin.left - parent.clientLeft + "px",
      top: box.top - origin.top - parent.clientTop + "px",
      width: box.width + "px", height: box.height + "px",
    });
    this.layer.hidden = !box.width || !box.height;
  }

  show(assets: MediaAsset[], selection: Selection) {
    this.clear();
    for (const asset of assets) {
      const rect = mediaRect(asset, selection.split);
      if (!rect || (asset.kind === "animation" && (!asset.frameCount || !(asset.fps > 0)))) continue;
      const box = document.createElement("div");
      box.className = "media-region";
      Object.assign(box.style, { left: rect.left * 100 + "%", top: rect.top * 100 + "%", width: rect.width * 100 + "%", height: rect.height * 100 + "%" });
      const image = document.createElement("div");
      image.className = "media-picture";
      const hit = document.createElement("button");
      hit.type = "button";
      hit.className = this.audience ? "media-hit audience-hit" : "media-hit";
      const label = tr(asset.kind === "video" ? "Play / pause video · V / Space" : "Play / pause animation");
      hit.setAttribute("aria-label", label);
      if (!this.audience) hit.title = label;
      hit.onclick = () => this.click(asset);
      box.append(image, hit);
      this.layer.append(box);
      const region: Region = { asset, image };
      if (asset.kind === "animation") region.frame = new FramePlayer(image, asset, selection, this.error);
      this.regions.set(asset.id, region);
    }
    this.align();
  }

  updateAnimations(clocks: Record<string, FrameClock>) {
    for (const [id, region] of this.regions) region.frame?.update(clocks[id]);
  }

  clear() {
    this.regions.forEach(region => region.frame?.dispose());
    this.regions.clear();
    this.layer.replaceChildren();
    this.layer.hidden = true;
  }
}
