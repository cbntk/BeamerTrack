import assert from "node:assert/strict";
import test from "node:test";
import { Clock, signedTime } from "../clock.ts";
import { markerHit, previewBand, previewBounds, timelineFraction, weightedPageAt } from "../timeline-geometry.ts";

test("weighted hit testing respects fractional budgets, boundaries and the one-pixel track inset", () => {
  const sums = [0.5, 1.5, 10];
  assert.equal(weightedPageAt(-4, 102, sums), 1);
  assert.equal(weightedPageAt(6, 102, sums), 1);
  assert.equal(weightedPageAt(6.01, 102, sums), 2);
  assert.equal(weightedPageAt(16, 102, sums), 2);
  assert.equal(weightedPageAt(105, 102, sums), 3);
  assert.equal(timelineFraction(61.5, 102), 0.605);
  assert.equal(timelineFraction(300, 102), 1);
  assert.equal(timelineFraction(-2, 102), 0);
});

test("marker takes priority over slide navigation and active previews retain a wider corridor", () => {
  assert.ok(markerHit(51, 10, 102, 0.5));
  assert.ok(markerHit(57, 55, 102, 0.5));
  assert.ok(!markerHit(57.1, 10, 102, 0.5));
  assert.ok(!markerHit(51, 58, 102, 0.5));
  assert.ok(previewBand(10, false));
  assert.ok(!previewBand(30, false));
  assert.ok(previewBand(39, true));
  assert.ok(previewBand(2, true));
  assert.ok(!previewBand(42, true));
});

test("resized previews fit into small windows and tall slides keep their aspect ratio", () => {
  const right = previewBounds(740, 670, 1000, 16 / 9, 760, 700);
  assert.ok(right.imageWidth <= 800);
  assert.ok(right.left + right.imageWidth + 12 <= 756);
  const top = previewBounds(1, 55, 80, 16 / 9, 800, 700);
  assert.equal(top.left, 4);
  assert.equal(top.top, 4);
  assert.equal(top.imageWidth, 120);
  const small = previewBounds(3, 180, 400, 0.5, 470, 180);
  assert.ok(small.imageHeight + small.top + 32 <= 180);
  assert.equal(small.imageWidth / small.imageHeight, 0.5);
});

test("seek preserves the selected slide and its elapsed time, stops exactly at total and can resume", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const clock = new Clock();
  clock.configure([10, 50], null);
  clock.start();
  now += 1000;
  clock.snapshot(2);
  now += 2500;
  clock.seek(37.25);
  let snapshot = clock.snapshot(2);
  assert.equal(snapshot.elapsed, 37.25);
  assert.equal(snapshot.slideElapsed, 2.5);
  assert.equal(snapshot.page, 2);
  assert.ok(snapshot.running);
  clock.seek(100);
  assert.equal(clock.elapsed(), 60);
  assert.ok(!clock.running);
  clock.seek(-10);
  assert.equal(clock.elapsed(), 0);
  assert.ok(!clock.running);
  clock.start();
  now += 60000;
  assert.equal(clock.running, false);
  assert.throws(() => clock.seek(NaN), RangeError);
});

test("deviation uses the whole slide window and configured warning colors in either direction", t => {
  let wall = 100000;
  t.mock.method(Date, "now", () => wall);
  const clock = new Clock();
  clock.configure([25, 30, 45], null);
  const limits = { enabled: true, warning: 3, critical: 10 };
  assert.equal(clock.snapshot(2, limits).status, "ready");
  clock.seek(14);
  let state = clock.snapshot(2, limits);
  assert.deepEqual([state.delta, state.status, state.level], [-11, "fast", "critical"]);
  assert.equal(signedTime(state.delta), "−00:11");
  assert.equal(state.progress, 0.55);
  clock.seek(40);
  assert.equal(clock.snapshot(2, limits).level, "ok");
  clock.seek(58);
  state = clock.snapshot(2, limits);
  assert.deepEqual([state.delta, state.status, state.level], [3, "slow", "warning"]);
  assert.equal(signedTime(state.delta), "+00:03");
  assert.equal(clock.snapshot(2, { ...limits, enabled: false }).level, "ready");
  clock.finish();
  wall += 50000;
  state = clock.snapshot(3, limits);
  assert.deepEqual([state.delta, state.status, state.level, state.endTimestamp], [-42, "finished", "critical", 100000]);
  clock.start();
  assert.ok(!clock.running);
  clock.reset();
  assert.ok(!clock.finished);
});

test("invalid imported budgets fail before corrupting an existing clock configuration", () => {
  const clock = new Clock();
  clock.configure([20, 40], 120);
  for (const [weights, total] of [[[], null], [[0], null], [[Infinity], null], [[1], -10], [[1e308, 1e308], null]]) {
    assert.throws(() => clock.configure(weights, total), RangeError);
    assert.equal(clock.total, 120);
  }
});
