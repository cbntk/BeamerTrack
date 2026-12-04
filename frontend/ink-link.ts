import { isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { inkPatch, receiveInk, type InkFrame, type InkPatch, type Stroke } from "./ink";
import { InkOverlay } from "./ink-overlay";

interface Selection { id: string | null; page: number; split: boolean }
interface Message extends Selection { revision: number; patch: InkPatch }
const same = (left: Selection, right: Selection) =>
  left.id === right.id && left.page === right.page && left.split === right.split;

export function publishInk(
  selection: () => Selection,
  frame: () => InkFrame,
  onHistory: (action: "undo" | "redo") => void,
  report: (reason: unknown) => void,
) {
  const lengths = new Map<number, number>();
  let revision = 0, reset = true, dirty = false, sending = false, active = false;
  let scheduled = 0;

  async function send() {
    scheduled = 0;
    if (sending || !active || !dirty) return;
    sending = true;
    dirty = false;
    const message = { ...selection(), revision: ++revision, patch: inkPatch(frame(), lengths, reset) };
    reset = false;
    try {
      await emitTo("audience", "ink-update", message);
    } catch (error) {
      reset = true;
      report(error);
    } finally {
      sending = false;
      if (dirty) schedule();
    }
  }

  function schedule(full = false) {
    reset ||= full;
    dirty = true;
    if (active && !sending && !scheduled) scheduled = requestAnimationFrame(() => void send());
  }

  if (isTauri()) {
    void Promise.all([
      listen<Selection>("ink-request", ({ payload }) => {
        if (!same(selection(), payload)) return;
        active = true;
        dirty = reset = true;
        void send();
      }),
      listen<boolean>("audience-open", ({ payload }) => { if (!payload) active = false; }),
      listen<"undo" | "redo">("ink-history", ({ payload }) => {
        if (payload === "undo" || payload === "redo") onHistory(payload);
      }),
    ]).catch(report);
  }
  return schedule;
}

export function mirrorInk(pdfHost: HTMLElement, report: (error: unknown) => void) {
  const overlay = new InkOverlay(pdfHost);
  const strokes = new Map<number, Stroke>();
  let current: Selection = { id: null, page: 1, split: false };
  let visible = false, revision = -1, initialized = false;
  const empty = { strokes: [], laser: null };
  return {
    async start() {
      await listen<Message>("ink-update", ({ payload }) => {
        if (!visible || !same(current, payload) || payload.revision <= revision) return;
        if (!initialized && !payload.patch.reset) return;
        initialized = true;
        revision = payload.revision;
        overlay.show(receiveInk(strokes, payload.patch), current.split, true);
      });
    },
    select(selection: Selection, black: boolean) {
      const shown = !!selection.id && !black;
      if (same(current, selection) && shown === visible) return;
      current = selection;
      visible = shown;
      initialized = false;
      strokes.clear();
      overlay.show(empty, current.split, false);
      if (visible) void emitTo("main", "ink-request", current).catch(report);
    },
  };
}
