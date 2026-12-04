// Coordinates are fractions of the uncropped PDF page. Width is measured in
// thousandths of that same page width, independent of display DPI and zoom.
export type Point = [number, number];
export interface Stroke { id: number; color: string; width: number; points: Point[] }
export interface Laser { point: Point; color: string; width: number }
export interface InkFrame { strokes: Stroke[]; laser: Laser | null }

interface History { strokes: Stroke[]; undo: Stroke[][]; redo: Stroke[][] }

export function pagePoint(x: number, y: number, width: number, height: number, split: boolean): Point | null {
  if (width <= 0 || height <= 0 || x < 0 || y < 0 || x > width || y > height) return null;
  return [x / width * (split ? 0.5 : 1), y / height];
}

function hit(stroke: Stroke, point: Point, width: number, height: number): boolean {
  const x = point[0] * width;
  const y = point[1] * height;
  const radius = 12 + stroke.width * width / 2000;
  let previous = stroke.points[0];
  return stroke.points.some(next => {
    const ax = previous[0] * width, ay = previous[1] * height;
    const dx = (next[0] - previous[0]) * width, dy = (next[1] - previous[1]) * height;
    previous = next;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq)) : 0;
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) <= radius;
  });
}

export class SlideInk {
  private documentId: string | null = null;
  private page = 1;
  private pages = new Map<number, History>();
  private drawing?: Stroke;
  private changedByGesture = false;
  private nextId = 0;
  laser: Laser | null = null;

  select(id: string | null, page: number) {
    this.finish();
    this.laser = null;
    if (this.documentId !== id) {
      this.pages.clear();
      this.documentId = id;
    }
    this.page = page;
  }

  private history(): History {
    let history = this.pages.get(this.page);
    if (!history) {
      history = { strokes: [], undo: [], redo: [] };
      this.pages.set(this.page, history);
    }
    return history;
  }

  get strokes() { return this.history().strokes; }

  private checkpoint() {
    if (this.changedByGesture) return;
    const history = this.history();
    history.undo.push([...history.strokes]);
    history.redo = [];
    this.changedByGesture = true;
  }

  pen(point: Point, color: string, width: number) {
    if (!this.drawing) {
      this.checkpoint();
      this.drawing = { id: ++this.nextId, color, width, points: [] };
      this.strokes.push(this.drawing);
    }
    const last = this.drawing.points.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) this.drawing.points.push(point);
  }

  erase(point: Point, fullWidth: number, height: number) {
    const remaining = this.strokes.filter(stroke => !hit(stroke, point, fullWidth, height));
    if (remaining.length === this.strokes.length) return;
    this.checkpoint();
    this.history().strokes = remaining;
  }

  finish() {
    this.drawing = undefined;
    this.changedByGesture = false;
  }

  restore(direction: "undo" | "redo") {
    this.finish();
    const history = this.history();
    const saved = history[direction].pop();
    if (!saved) return false;
    history[direction === "undo" ? "redo" : "undo"].push(history.strokes);
    history.strokes = saved;
    return true;
  }
}

// Send only new points during a gesture. A new audience window or a page
// change starts with a complete snapshot before receiving further patches.
export interface InkPatch {
  reset: boolean;
  removed: number[];
  appended: Stroke[];
  laser: Laser | null;
}

export function inkPatch(frame: InkFrame, lengths: Map<number, number>, reset: boolean): InkPatch {
  if (reset) lengths.clear();
  const live = new Set(frame.strokes.map(stroke => stroke.id));
  const removed = Array.from(lengths.keys()).filter(id => !live.has(id));
  for (const id of removed) lengths.delete(id);
  const appended: Stroke[] = [];
  for (const stroke of frame.strokes) {
    const offset = lengths.get(stroke.id) ?? 0;
    if (offset === stroke.points.length) continue;
    appended.push({ ...stroke, points: stroke.points.slice(offset) });
    lengths.set(stroke.id, stroke.points.length);
  }
  return { reset, appended, removed, laser: frame.laser };
}

export function receiveInk(strokes: Map<number, Stroke>, patch: InkPatch): InkFrame {
  if (patch.reset) strokes.clear();
  for (const id of patch.removed) strokes.delete(id);
  for (const update of patch.appended) {
    const existing = strokes.get(update.id);
    if (existing) {
      for (const point of update.points) existing.points.push(point);
    } else {
      strokes.set(update.id, { ...update, points: [...update.points] });
    }
  }
  return { strokes: [...strokes.values()].sort((a,b) => a.id - b.id), laser: patch.laser };
}
