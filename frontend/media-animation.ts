import { invoke } from "@tauri-apps/api/core";
import { loadPdfBytes, type Pdf } from "./pdf";
import { frameAt, mediaNow, type FrameClock, type MediaAsset, type Selection } from "./media-state";

// Each animation PDF contains one native appearance per page. Rendered frames
// are retained up to a total pixel budget so looping clips avoid repeated work.
export class FramePlayer {
  private pdf?: Pdf;
  private disposed = false;
  private busy = false;
  private clock?: FrameClock;
  private cache = new Map<number, HTMLCanvasElement>();
  private lastFrame = -2;
  private width = 0;
  private height = 0;
  private scheduled = 0;
  private resize: ResizeObserver;

  constructor(private readonly area: HTMLElement, private readonly asset: MediaAsset,
    selection: Selection, private readonly error: (reason: unknown) => void) {
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(area);
    void invoke<ArrayBuffer>("media_bytes", { id: selection.id, page: selection.page, assetId: asset.id })
      .then(async bytes => {
        if (this.disposed) return;
        const pdf = await loadPdfBytes(bytes);
        if (this.disposed) { await pdf.loadingTask.destroy(); return; }
        this.pdf = pdf;
        this.draw();
      }).catch(reason => { if (!this.disposed) this.error(reason); });
  }

  update(clock: FrameClock | undefined) {
    this.clock = clock;
    this.draw();
  }

  private draw() {
    cancelAnimationFrame(this.scheduled);
    this.scheduled = 0;
    if (this.disposed || !this.pdf || !this.clock) return;
    const frame = frameAt(this.asset, this.clock, mediaNow());
    if (this.clock.playing && (this.asset.loop || frame < this.asset.frameCount - 1)) {
      this.scheduled = requestAnimationFrame(() => this.draw());
    }
    const box = this.area.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2, 2048 / Math.max(1, box.width, box.height));
    const width = Math.round(box.width * scale);
    const height = Math.round(box.height * scale);
    if (!width || !height || this.busy) return;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.cache.clear();
      this.lastFrame = -2;
    }
    if (frame === this.lastFrame) return;
    if (frame < 0) {
      this.area.replaceChildren();
      this.lastFrame = frame;
      return;
    }
    const cached = this.cache.get(frame);
    if (cached) {
      this.area.replaceChildren(cached);
      this.lastFrame = frame;
      return;
    }
    this.busy = true;
    const pdf = this.pdf;
    void (async () => {
      const page = await pdf.getPage(frame + 1);
      if (this.disposed) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(width / base.width, height / base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({ canvas, viewport, background: "rgba(0,0,0,0)" }).promise;
      if (this.disposed) return;
      const limit = Math.max(1, Math.min(120, Math.floor(6_000_000 / (canvas.width * canvas.height))));
      if (this.cache.size >= limit) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(frame, canvas);
      this.area.replaceChildren(canvas);
      this.lastFrame = frame;
    })().catch(reason => {
      if (!this.disposed) { this.clock = undefined; this.error(reason); }
    }).finally(() => {
      this.busy = false;
      if (!this.disposed) this.draw();
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.scheduled);
    this.resize.disconnect();
    this.cache.clear();
    if (this.pdf) void this.pdf.loadingTask.destroy().catch(() => {});
    this.area.replaceChildren();
  }
}
