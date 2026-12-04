import assert from "node:assert/strict";
import test from "node:test";
import { frameAt, videoPosition, mediaRect, sameMediaPage } from "../media-state.ts";

test("animate clocks handle posters, pauses, non-looping completion and shared loop timing", () => {
  const asset = { fps: 6, frameCount: 12, loop: true };
  const state = { frame: 3, at: 1500, playing: true };
  assert.equal(frameAt(asset, state, 500), 3);
  assert.equal(frameAt(asset, state, 2500), 9);
  assert.equal(frameAt(asset, state, 3500), 3);
  assert.equal(frameAt({ ...asset, loop: false }, state, 3500), 11);
  assert.equal(frameAt(asset, { frame: -1, at: 0, playing: false }, 2500), -1);
  assert.equal(frameAt(asset, { frame: 5, at: 0, playing: false }, 2500), 5);
});

test("video follower compensates delivery delay, respects pause and clamps to duration", () => {
  const state = { asset: "clip", seconds: 2, at: 500, playing: true };
  assert.equal(videoPosition(state, 1500, 5), 3);
  assert.equal(videoPosition(state, 4500, 5), 5);
  assert.equal(videoPosition(state, 1500, NaN), 3);
  assert.equal(videoPosition({ ...state, playing: false }, 1500, 5), 2);
});

test("media areas follow full-page and split geometry and reject regions in private notes", () => {
  const asset = { rect: [0.1, 0.2, 0.4, 0.7] };
  const full = mediaRect(asset, false), split = mediaRect(asset, true);
  assert.equal(split.left, 2 * full.left);
  assert.equal(split.width, 2 * full.width);
  assert.equal(split.height, full.height);
  assert.equal(mediaRect({ rect: [0.5, 0, 1, 1] }, true), null);
  assert.equal(mediaRect({ rect: [0, 0, Infinity, 1] }, false), null);
  assert.equal(mediaRect({ rect: [0.7, 0.1, 0.3, 0.1] }, false), null);
  const selection = { id: "doc1", page: 5, split: true };
  assert.ok(sameMediaPage(selection, { ...selection }));
  assert.ok(!sameMediaPage(selection, { ...selection, id: "doc2" }));
  assert.ok(!sameMediaPage(selection, { ...selection, page: 4 }));
  assert.ok(!sameMediaPage(selection, { ...selection, split: false }));
});
