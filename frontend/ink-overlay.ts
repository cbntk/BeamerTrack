import { pagePoint, type InkFrame, type Point, type Stroke } from "./ink";

const ns = "http://www.w3.org/2000/svg";
const svg = <T extends keyof SVGElementTagNameMap>(tag: T) => document.createElementNS(ns, tag);

// Keep the PDF canvas separate from the vector ink. SVG stays transparent on
// native WebKit surfaces and scales without allocating another projector-size bitmap.
export class InkOverlay {
  readonly element = svg("svg");
  private readonly paths = new Map<number, { node: SVGPathElement; count: number }>();
  private readonly laser = svg("circle");
  private frame: InkFrame = { strokes: [], laser: null };
  private split = false;
  private pending = false;
  private enabled = false;
  private fullWidth = 0;
  private height = 0;

  constructor(private readonly pdfHost: HTMLElement) {
    this.element.classList.add("ink-overlay");
    this.element.setAttribute("aria-hidden", "true");
    this.element.setAttribute("focusable", "false");
    this.element.setAttribute("fill", "none");
    this.element.setAttribute("stroke-linecap", "round");
    this.element.setAttribute("stroke-linejoin", "round");
    this.element.setAttribute("hidden", "");
    this.laser.setAttribute("stroke", "white");
    this.laser.setAttribute("stroke-width", "1");
    pdfHost.after(this.element);
    // PDF.js replaces the rendered canvas on navigation and after resizing.
    new MutationObserver(() => this.draw()).observe(pdfHost, { childList: true });
    new ResizeObserver(() => this.draw()).observe(pdfHost);
  }

  show(frame: InkFrame, split: boolean, enabled: boolean) {
    this.frame = frame;
    this.split = split;
    this.enabled = enabled;
    if (!enabled) this.element.setAttribute("hidden", "");
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  point(event: PointerEvent): Point | null {
    const rect = this.element.getBoundingClientRect();
    return pagePoint(event.clientX - rect.x, event.clientY - rect.y, rect.width, rect.height, this.split);
  }

  private path(stroke: Stroke, resized: boolean): SVGPathElement {
    let path = this.paths.get(stroke.id);
    if (!path) {
      const node = svg("path");
      node.setAttribute("stroke", stroke.color);
      path = { node, count: 0 };
      this.paths.set(stroke.id, path);
    }
    if (resized || path.count !== stroke.points.length) {
      const points = stroke.points.map(([x, y]) => (x * this.fullWidth).toFixed(2) + " " + (y * this.height).toFixed(2));
      // A zero-length segment with round caps paints a tap as a dot.
      path.node.setAttribute("d", "M" + points.join(" L") + (points.length === 1 ? "l0 0" : ""));
      path.node.setAttribute("stroke-width", String(stroke.width * this.fullWidth / 1000));
      path.count = points.length;
    }
    return path.node;
  }

  private draw() {
    const pdf = this.pdfHost.querySelector("canvas");
    const parent = this.element.parentElement;
    if (!this.enabled || !pdf || !parent) {
      this.element.setAttribute("hidden", "");
      return;
    }
    const bounds = pdf.getBoundingClientRect();
    const origin = parent.getBoundingClientRect();
    const { width, height } = bounds;
    if (!width || !height) { this.element.setAttribute("hidden", ""); return; }
    this.element.removeAttribute("hidden");
    const style = this.element.style;
    style.left = (bounds.left - origin.left - parent.clientLeft) + "px";
    style.top = (bounds.top - origin.top - parent.clientTop) + "px";
    style.width = width + "px";
    style.height = height + "px";
    this.element.setAttribute("viewBox", [0, 0, width, height].join(" "));
    const fullWidth = this.split ? width * 2 : width;
    const resized = fullWidth !== this.fullWidth || height !== this.height;
    this.fullWidth = fullWidth;
    this.height = height;
    const live = new Set(this.frame.strokes.map(stroke => stroke.id));
    for (const id of this.paths.keys()) if (!live.has(id)) this.paths.delete(id);
    const nodes: SVGElement[] = this.frame.strokes.map(stroke => this.path(stroke, resized));
    const dot = this.frame.laser;
    if (dot) {
      this.laser.setAttribute("cx", String(dot.point[0] * fullWidth));
      this.laser.setAttribute("cy", String(dot.point[1] * height));
      this.laser.setAttribute("r", String(Math.max(2, dot.width * fullWidth / 600)));
      this.laser.setAttribute("fill", dot.color);
      nodes.push(this.laser);
    }
    // Preserve PDF stacking order when undo restores a stroke in the middle.
    if (nodes.length !== this.element.childElementCount || nodes.some((n, i) => n !== this.element.children[i])) {
      this.element.replaceChildren(...nodes);
    }
  }
}
