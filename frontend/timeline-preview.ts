import { PageSurface, type Pdf } from "./pdf";
import { clamp, previewBounds } from "./timeline-geometry";

const sizeKey = "beamertrack.timeline.previewWidth";

function preferredWidth() {
  const saved = Number(localStorage.getItem(sizeKey));
  return Number.isFinite(saved) && saved > 0 ? clamp(saved, 120, 800) : 240;
}

export class TimelinePreview {
  readonly element = document.createElement("aside");
  private image = document.createElement("div");
  private caption = document.createElement("span");
  private surface: PageSurface;
  private generation = 0;
  private page = 0;
  private width = preferredWidth();
  private ratio = 16 / 9;
  private anchor = 0;
  private top = 0;
  private resize?: { edge: string; width: number; x: number; y: number; ratio: number };
  get resizing() { return !!this.resize; }

  constructor(private readonly report: (error: unknown) => void) {
    this.element.className = "timeline-preview";
    this.element.hidden = true;
    this.element.setAttribute("role", "tooltip");
    this.image.className = "timeline-preview-image";
    this.element.append(this.image, this.caption);
    document.body.append(this.element);
    this.surface = new PageSurface(this.image, report);
    this.element.onpointerdown = event => {
      const edge = this.edge(event);
      if (event.button !== 0 || !edge || this.resize) return;
      this.element.setPointerCapture(event.pointerId);
      this.resize = { edge, width: this.width, x: event.clientX, y: event.clientY, ratio: this.ratio };
      event.preventDefault();
    };
    this.element.onpointermove = event => {
      const edge = this.resize?.edge ?? this.edge(event);
      this.element.style.cursor = !edge ? "" : ["left", "right"].includes(edge) ? "ew-resize" : "ns-resize";
      if (!this.resize) return;
      const dx = event.clientX - this.resize.x;
      const dy = (event.clientY - this.resize.y) * this.resize.ratio;
      const change = edge === "left" ? -dx : edge === "right" ? dx : edge === "top" ? -dy : dy;
      this.width = clamp(Math.round(this.resize.width + change), 120, 800);
      this.position();
    };
    this.element.onlostpointercapture = () => {
      if (this.resize) localStorage.setItem(sizeKey, String(this.width));
      this.resize = undefined;
    };
    window.addEventListener("resize", () => { if (!this.element.hidden) this.position(); });
    window.addEventListener("storage", event => {
      if ((event.key === sizeKey || event.key === null) && !this.resize) {
        this.width = preferredWidth();
        if (!this.element.hidden) this.position();
      }
    });
  }

  private edge(event: PointerEvent) {
    const rect = this.element.getBoundingClientRect();
    if (event.clientX - rect.left <= 9) return "left";
    if (rect.right - event.clientX <= 10) return "right";
    if (event.clientY - rect.top <= 9) return "top";
    if (rect.bottom - event.clientY <= 10) return "bottom";
    return "";
  }

  private position() {
    const { left, top, imageWidth, imageHeight } = previewBounds(this.anchor, this.top, this.width, this.ratio, innerWidth, innerHeight);
    this.element.style.left = left + "px";
    this.element.style.top = top + "px";
    this.image.style.width = imageWidth + "px";
    this.image.style.height = imageHeight + "px";
  }

  show(pdf: Pdf, page: number, split: boolean, anchor: number, barTop: number) {
    if (this.resize) return;
    if (this.element.hidden) this.width = preferredWidth();
    this.anchor = anchor;
    this.top = barTop;
    this.position();
    this.element.hidden = false;
    if (this.page === page) return;
    this.page = page;
    this.caption.textContent = `${page} / ${pdf.numPages}`;
    const generation = ++this.generation;
    this.surface.clear();
    void pdf.getPage(page).then(slide => {
      if (generation !== this.generation) return;
      const view = slide.getViewport({ scale: 1 });
      this.ratio = view.width / view.height * (split ? 0.5 : 1);
      this.position();
      this.surface.show(pdf, page, split ? "left" : "full");
    }).catch(error => { if (generation === this.generation) this.report(error); });
  }

  hide() {
    this.element.hidden = true;
    this.resize = undefined;
    this.page = 0;
    this.generation++;
    this.surface.clear();
  }
}
