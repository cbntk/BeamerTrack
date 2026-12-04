import assert from "node:assert/strict";
import test from "node:test";
import { SlideInk, inkPatch, receiveInk, pagePoint } from "../ink.ts";

test("split notes, letterboxing and display resizing preserve PDF coordinates", () => {
  assert.deepEqual(pagePoint(80, 60, 160, 120, true), [.25,.5]);
  assert.deepEqual(pagePoint(160, 120, 640, 240, false), [.25,.5]);
  assert.equal(pagePoint(-1, 0, 100, 100, false), null);
  assert.equal(pagePoint(100, 101, 100, 100, true), null);
  assert.equal(pagePoint(0, 0, 0, 0, true), null);
});

test("one erase gesture removes entire intersected strokes and undoes in one step", () => {
  const ink = new SlideInk();
  ink.select("deck", 2);
  for (const y of [.25, .75]) {
    ink.pen([.1, y], "#ff0000", 3);
    ink.pen([.9, y], "#ff0000", 3);
    ink.finish();
  }
  ink.erase([.5,.25], 1000, 500);
  ink.erase([.5,.75], 1000, 500);
  ink.finish();
  assert.equal(ink.strokes.length, 0);
  assert.equal(ink.restore("undo"), true);
  assert.equal(ink.strokes.length, 2);
  ink.select("deck", 1);
  assert.equal(ink.restore("redo"), false);
  assert.equal(ink.strokes.length, 0);
  ink.select("deck", 2);
  assert.equal(ink.restore("redo"), true);
  assert.equal(ink.strokes.length, 0);
  assert.equal(ink.restore("undo"), true);
  ink.pen([.5,.5], "#008800", 8);
  ink.finish();
  assert.equal(ink.restore("redo"), false);
  assert.equal(ink.strokes.length, 3);
  ink.select("new deck", 2);
  assert.equal(ink.strokes.length, 0);
  assert.equal(ink.restore("undo"), false);
});

test("mirrors receive incremental points, single dots, erases, lasers and restored strokes", () => {
  const ink = new SlideInk(), lengths = new Map(), mirror = new Map();
  ink.select("deck", 1);
  ink.pen([0,.5], "#abcdef", 2);
  let frame = receiveInk(mirror, inkPatch(ink, lengths, true));
  assert.deepEqual(frame.strokes, ink.strokes);
  ink.pen([.25,.25], "#abcdef", 2);
  const delta = inkPatch(ink, lengths, false);
  assert.deepEqual(delta.appended[0].points, [[.25,.25]]);
  frame = receiveInk(mirror, delta);
  assert.deepEqual(frame.strokes, ink.strokes);
  ink.finish();
  ink.laser = { point:[.25,.3], width:4, color:"#ffff00" };
  assert.deepEqual(receiveInk(mirror, inkPatch(ink, lengths, false)).laser, ink.laser);
  ink.erase([.125,.375], 2500, 750);
  ink.finish();
  assert.deepEqual(receiveInk(mirror, inkPatch(ink, lengths, false)).strokes, []);
  ink.restore("undo");
  assert.deepEqual(receiveInk(mirror, inkPatch(ink, lengths, false)).strokes, ink.strokes);
  ink.select("deck", 3);
  assert.deepEqual(receiveInk(mirror, inkPatch(ink, lengths, true)), {strokes: [], laser: null});
});

test("unaffected undo history survives an eraser miss", () => {
  const ink = new SlideInk();
  ink.select("deck", 1);
  ink.pen([.5,.5], "#ffffff", 4);
  ink.finish();
  ink.restore("undo");
  ink.erase([.5,.5], 1000, 500);
  ink.finish();
  assert.equal(ink.restore("redo"), true);
  ink.erase([.515,.5], 1000, 500);
  assert.equal(ink.strokes.length, 1);
  ink.erase([.512,.5], 1000, 500);
  assert.equal(ink.strokes.length, 0);
});
