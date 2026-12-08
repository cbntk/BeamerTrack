export const formatTime = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(value / 60) % 60;
  const tail = [minutes, value % 60].map(part => String(part).padStart(2, "0")).join(":");
  return value >= 3600 ? Math.floor(value / 3600) + ":" + tail : tail;
};

export function parseDuration(text: string): number | undefined {
  const fields = text.trim().replace(",", ".").split(":");
  if (fields.length > 3 || !fields.every(part => /^\d+(?:\.\d+)?$/.test(part))) return;
  if (fields.length > 1 && fields.some((part, i) => (i > 0 && +part >= 60) || (i < fields.length - 1 && part.includes(".")))) return;
  const value = fields.reduce((sum, part) => sum * 60 + Number(part), 0);
  if (Number.isFinite(value) && value > 0) return value;
}

export interface Thresholds {
  enabled: boolean;
  warning: number;
  critical: number;
}

export const defaultThresholds: Thresholds = { enabled: true, warning: 15, critical: 60 };

export function signedTime(seconds: number) {
  return (seconds < 0 ? "−" : "+") + formatTime(Math.abs(seconds));
}

export interface TimingSnapshot {
  page: number;
  count: number;
  start: number;
  end: number;
  elapsed: number;
  total: number;
  remaining: number;
  slideElapsed: number;
  delta: number;
  progress: number;
  timeProgress: number;
  running: boolean;
  started: boolean;
  finished: boolean;
  endTimestamp: number;
  status: "ready" | "fast" | "slow" | "on_time" | "finished";
  level: "ready" | "ok" | "warning" | "critical";
}

export class Clock {
  private accumulated = 0;
  private since?: number;
  private endTimes: number[] = [];
  private endingAt?: Date;
  private finishedAt?: Date;
  private currentPage = 1;
  private slideStarted = 0;
  get finished() { return this.finishedAt !== undefined; }
  started = false;
  total = 0;

  get running() { this.elapsed(); return this.since !== undefined; }

  configure(weights: number[], total: number | null) {
    const sum = weights.reduce((s, weight) => s + weight, 0);
    if (sum <= 0 || !weights.every(w => Number.isFinite(w) && w >= 0) || !Number.isFinite(sum)
      || (total !== null && (!Number.isFinite(total) || total <= 0))) {
      throw new RangeError("Invalid slide duration.");
    }
    this.total = total ?? sum;
    let cumulative = 0;
    this.endTimes = weights.map(weight => {
      cumulative += weight;
      return this.total === sum ? cumulative : cumulative / sum * this.total;
    });
    this.accumulated = Math.min(this.accumulated, this.total);
  }

  window(page: number) {
    return { start: this.endTimes[page - 2] ?? 0, end: this.endTimes[page - 1] ?? 0 };
  }

  elapsed() {
    const elapsed = this.accumulated + (this.since === undefined ? 0 : (performance.now() - this.since) / 1000);
    if (this.since !== undefined && elapsed >= this.total) {
      this.accumulated = this.total;
      this.since = undefined;
      this.endingAt = new Date(Date.now() - (elapsed - this.total) * 1000);
    }
    return Math.min(elapsed, this.total);
  }

  endTime(elapsed: number) {
    if (this.finishedAt) return this.finishedAt;
    if (elapsed === this.total && this.endingAt) return this.endingAt;
    return new Date(Date.now() + (this.total - elapsed) * 1000);
  }

  start() {
    if (this.finished || this.running || this.accumulated >= this.total) return;
    this.since = performance.now();
    this.started = true;
    this.endingAt = undefined;
  }

  pause() {
    this.accumulated = this.elapsed();
    this.since = undefined;
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) throw new RangeError("Invalid timer position.");
    const current = this.elapsed();
    const wasRunning = this.since !== undefined;
    const target = Math.max(0, Math.min(this.total, seconds));
    this.slideStarted += target - current;
    this.accumulated = target;
    if (wasRunning) this.since = target < this.total ? performance.now() : undefined;
    this.endingAt = target === this.total ? new Date(Date.now()) : undefined;
    if (target > 0) this.started = true;
  }

  finish() {
    if (this.finished) return;
    this.pause();
    this.finishedAt = new Date(Date.now());
  }

  snapshot(page: number, thresholds: Thresholds = defaultThresholds): TimingSnapshot {
    const elapsed = this.elapsed();
    const count = this.endTimes.length;
    const selected = Math.max(1, Math.min(count, page));
    if (selected !== this.currentPage) {
      this.currentPage = selected;
      this.slideStarted = elapsed;
    }
    const { start, end } = this.window(selected);
    let delta = 0;
    if (this.finished) delta = elapsed - this.total;
    else if (this.started) delta = elapsed < start ? elapsed - start : Math.max(0, elapsed - end);
    const status = this.finished ? "finished" : !this.started ? "ready" : delta < 0 ? "fast" : delta > 0 ? "slow" : "on_time";
    const difference = Math.abs(delta);
    const level = !this.started || !thresholds.enabled ? "ready"
      : difference >= thresholds.critical ? "critical" : difference >= thresholds.warning ? "warning" : "ok";
    return {
      page: selected, count, start, end, elapsed, total: this.total, remaining: this.total - elapsed,
      delta, level, status, slideElapsed: Math.max(0, elapsed - this.slideStarted),
      running: this.running, started: this.started, finished: this.finished,
      progress: this.total ? end / this.total : 0, timeProgress: this.total ? elapsed / this.total : 0,
      endTimestamp: this.endTime(elapsed).getTime(),
    };
  }

  reset() {
    this.since = undefined;
    this.accumulated = 0;
    this.started = false;
    this.endingAt = undefined;
    this.finishedAt = undefined;
    this.slideStarted = 0;
  }
}
