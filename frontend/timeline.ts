import { formatTime, type TimingSnapshot } from "./clock";
import { onLanguageChange, tr } from "./i18n";
import type { Pdf } from "./pdf";
import { markerHit, previewBand, timelineFraction, weightedPageAt } from "./timeline-geometry";
import { TimelinePreview } from "./timeline-preview";
import "./timeline.css";

export interface TimelineActions {
  page: (page: number) => void;
  seek: (seconds: number) => void;
  error: (error: unknown) => void;
}

export class WeightedTimeline {
  private bars = document.createElement("div");
  private slider = document.createElement("div");
  private fill = document.createElement("i");
  private marker = document.createElement("i");
  private end = document.createElement("span");
  private preview: TimelinePreview;
  private deck: Pdf | null = null;
  private split = false;
  private cumulative: number[] = [];
  private pages: number[] = [];
  private snapshot?: TimingSnapshot;
  private selected = 0;
  private pointer?: number;
  private previewActive = false;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private closeTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly host: HTMLElement, private readonly actions: TimelineActions) {
    host.classList.add("weighted-timeline");
    this.bars.className = "timeline-pages";
    this.slider.className = "timeline-slider";
    this.marker.className = "timeline-marker";
    this.marker.setAttribute("aria-hidden", "true");
    this.slider.tabIndex = 0;
    this.slider.setAttribute("role", "slider");
    this.slider.setAttribute("aria-valuemin", "0");
    this.slider.append(this.fill);
    const labels = document.createElement("div");
    labels.className = "timeline-labels";
    const zero = document.createElement("span");
    zero.textContent = "00:00";
    labels.append(zero, this.end);
    host.append(this.bars, this.slider, this.marker, labels);
    this.preview = new TimelinePreview(actions.error);
    this.preview.element.onpointerenter = () => clearTimeout(this.closeTimer);
    this.preview.element.onpointerleave = () => this.scheduleClose();
    host.onpointermove = e => this.move(e);
    host.onpointerdown = e => this.down(e);
    host.onpointerup = e => {
      if (this.pointer !== e.pointerId) return;
      this.seek(e);
      host.releasePointerCapture(e.pointerId);
    };
    host.onlostpointercapture = () => {
      this.pointer = undefined;
      host.classList.remove("dragging");
    };
    host.onpointerleave = () => {
      clearTimeout(this.previewTimer);
      host.classList.remove("marker-hover");
      this.scheduleClose();
    };
    this.slider.onkeydown = e => {
      const state = this.snapshot;
      if (!state) return;
      const step = e.altKey ? 0.1 : e.shiftKey ? 10 : 1;
      const targets: Record<string, number> = {
        ArrowLeft: state.elapsed - step, ArrowDown: state.elapsed - step,
        ArrowRight: state.elapsed + step, ArrowUp: state.elapsed + step,
        Home: 0, End: state.total, PageDown: state.elapsed - 10, PageUp: state.elapsed + 10,
      };
      if (!(e.key in targets)) return;
      e.preventDefault();
      e.stopPropagation();
      actions.seek(Math.max(0, Math.min(state.total, targets[e.key])));
    };
    onLanguageChange(() => {
      this.slider.setAttribute("aria-label", tr("Elapsed time"));
      Array.from(this.bars.children).forEach((button, i) => button.setAttribute("aria-label", tr("Slide {page}", { page: this.pages[i] })));
    });
    window.addEventListener("blur", () => this.cancelPreview());
  }

  setDeck(pdf: Pdf | null, weights: number[], split: boolean) {
    this.cancelPreview();
    this.deck = pdf;
    this.split = split;
    this.selected = 0;
    let sum = 0;
    this.pages = weights.flatMap((weight, i) => weight > 0 ? [i + 1] : []);
    this.cumulative = this.pages.map(page => (sum += weights[page - 1]));
    this.bars.replaceChildren(...this.pages.map(number => {
      const w = weights[number - 1];
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.slide = String(number);
      button.style.width = (100 * w / sum) + "%";
      button.setAttribute("aria-label", tr("Slide {page}", { page: number }));
      button.onclick = event => { if (!event.detail) this.actions.page(number); };
      return button;
    }));
    if (this.snapshot) this.update(this.snapshot);
  }

  update(state: TimingSnapshot) {
    this.snapshot = state;
    this.slider.setAttribute("aria-label", tr("Elapsed time"));
    this.slider.setAttribute("aria-valuemax", String(state.total));
    this.slider.setAttribute("aria-valuenow", state.elapsed.toFixed(2));
    this.slider.setAttribute("aria-valuetext", formatTime(state.elapsed));
    this.host.dataset.level = state.level;
    this.host.style.setProperty("--elapsed", (state.timeProgress * 100) + "%");
    this.end.textContent = formatTime(state.total);
    if (this.selected === state.page) return;
    this.selected = state.page;
    Array.from(this.bars.children).forEach((el, i) => {
      const page = this.pages[i];
      (el as HTMLElement).dataset.state = page === state.page ? "current" : page < state.page ? "passed" : "upcoming";
      el.setAttribute("aria-current", page === state.page ? "step" : "false");
    });
  }

  private coords(e: PointerEvent) {
    const rect = this.host.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const onMarker = markerHit(x, y, rect.width, this.snapshot?.timeProgress ?? 0);
    return { x, y, rect, onMarker };
  }

  private seek(e: PointerEvent) {
    if (!this.snapshot) return;
    const { x, rect } = this.coords(e);
    this.actions.seek(timelineFraction(x, rect.width) * this.snapshot.total);
  }

  private down(e: PointerEvent) {
    if (e.button !== 0 || !this.snapshot || this.pointer !== undefined) return;
    const { x, y, rect, onMarker } = this.coords(e);
    this.cancelPreview();
    if (onMarker || (y >= 33 && y <= 50)) {
      this.pointer = e.pointerId;
      this.host.setPointerCapture(e.pointerId);
      this.host.classList.add("dragging");
      this.slider.focus({ preventScroll: true });
      if (!onMarker) this.seek(e);
      e.preventDefault();
    } else if (y >= 8 && y <= 25 && this.cumulative.length) {
      this.actions.page(this.pages[weightedPageAt(x, rect.width, this.cumulative) - 1]);
    }
  }

  private move(e: PointerEvent) {
    if (this.pointer !== undefined) {
      if (this.pointer === e.pointerId) this.seek(e);
      return;
    }
    const { x, y, rect, onMarker } = this.coords(e);
    this.host.classList.toggle("marker-hover", onMarker);
    clearTimeout(this.previewTimer);
    clearTimeout(this.closeTimer);
    if (!this.deck || e.pointerType === "touch" || !previewBand(y, this.previewActive)) {
      this.cancelPreview();
      return;
    }
    if (onMarker) { this.preview.hide(); return; }
    const page = this.pages[weightedPageAt(x, rect.width, this.cumulative) - 1];
    const preview = () => {
      if (!this.deck || !this.host.getClientRects().length) return;
      this.previewActive = true;
      this.preview.show(this.deck, page, this.split, e.clientX, rect.top);
    };
    if (this.previewActive) preview();
    else this.previewTimer = setTimeout(preview, 600);
  }

  private scheduleClose() {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      if (!this.preview.resizing && !this.preview.element.matches(":hover") && !this.host.matches(":hover")) this.cancelPreview();
    }, 300);
  }

  private cancelPreview() {
    clearTimeout(this.previewTimer);
    clearTimeout(this.closeTimer);
    this.previewActive = false;
    this.preview.hide();
  }
}
