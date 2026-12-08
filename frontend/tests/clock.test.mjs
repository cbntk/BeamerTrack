import assert from "node:assert/strict";
import test from "node:test";
import { Clock, formatTime, parseDuration } from "../clock.ts";

test("one-based slide windows scale with the total and close exactly at its end", () => {
  const clock = new Clock();
  clock.configure([10, 120, 30], null);
  assert.equal(clock.total, 160);
  assert.deepEqual(clock.window(1), { start: 0, end: 10 });
  assert.deepEqual(clock.window(2), { start: 10, end: 130 });
  assert.deepEqual(clock.window(3), { start: 130, end: 160 });

  clock.configure([10, 120, 30], 480);
  assert.deepEqual(clock.window(1), { start: 0, end: 30 });
  assert.deepEqual(clock.window(2), { start: 30, end: 390 });
  assert.deepEqual(clock.window(3), { start: 390, end: 480 });

  clock.configure([1, 1, 1], 10);
  assert.equal(clock.window(2).end, clock.window(3).start);
  assert.equal(clock.window(3).end, 10);
});

test("skipping a five-minute slide preserves a running 25-minute schedule", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const clock = new Clock();
  clock.configure([600, 300, 600], null);
  clock.start();
  now += 90_000;
  clock.configure([600, 0, 600], clock.total);
  assert.deepEqual(clock.window(1), { start: 0, end: 750 });
  assert.deepEqual(clock.window(2), { start: 750, end: 750 });
  assert.deepEqual(clock.window(3), { start: 750, end: 1500 });
  assert.equal(clock.elapsed(), 90);
  assert.ok(clock.running);
  clock.configure([600, 300, 600], clock.total);
  assert.deepEqual(clock.window(2), { start: 600, end: 900 });
});

test("pause preserves elapsed time while wall-clock changes shift the planned end", t => {
  let monotonic = 100;
  let wall = 100000;
  t.mock.method(performance, "now", () => monotonic);
  t.mock.method(Date, "now", () => wall);
  const clock = new Clock();
  clock.configure([30, 15], null);
  clock.window(2);
  assert.equal(clock.started, false);
  assert.equal(clock.elapsed(), 0);

  clock.start();
  monotonic += 12500;
  wall += 3600000;
  clock.start();
  assert.equal(clock.elapsed(), 12.5);
  clock.pause();
  monotonic += 5000;
  wall += 5000;
  assert.equal(clock.running, false);
  assert.equal(clock.elapsed(), 12.5);
  assert.equal(clock.endTime(clock.elapsed()).getTime(), wall + 32500);

  clock.start();
  monotonic += 2500;
  assert.equal(clock.elapsed(), 15);
  clock.reset();
  assert.equal(clock.running, false);
  assert.equal(clock.started, false);
  assert.equal(clock.elapsed(), 0);
  assert.equal(clock.total, 45);
});

test("a late timer tick stops at the budget and keeps the original end time", t => {
  let monotonic = 0;
  let wall = 100000;
  t.mock.method(performance, "now", () => monotonic);
  t.mock.method(Date, "now", () => wall);
  const clock = new Clock();
  clock.configure([5], null);
  clock.start();
  monotonic += 7000;
  wall += 7000;
  assert.equal(clock.elapsed(), 5);
  assert.equal(clock.running, false);
  assert.equal(clock.endTime(clock.elapsed()).getTime(), 105000);
  wall += 10000;
  clock.start();
  assert.equal(clock.running, false);
  assert.equal(clock.endTime(clock.elapsed()).getTime(), 105000);
  clock.reset();
  clock.start();
  assert.equal(clock.running, true);
});

test("duration fields accept seconds, fractional seconds and positive colon times", () => {
  for (const [input, expected] of [[" 25 ", 25], ["5,5", 5.5], ["02:05", 125], ["1:05:08.5", 3908.5]]) {
    assert.equal(parseDuration(input), expected, input);
  }
  for (const invalid of ["", "0", "00:00", "-1", "3e2", "1:60", "1:60:00", "1.5:00", ":05", "1:2:3:4"]) {
    assert.equal(parseDuration(invalid), undefined, invalid);
  }
  assert.equal(formatTime(3599.8), "59:59");
  assert.equal(formatTime(3600), "1:00:00");
});
