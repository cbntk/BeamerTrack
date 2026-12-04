import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { mirrorMedia } from "./media-mirror";
import { mirrorInk } from "./ink-link";
import "./annotations.css";
import type { AudienceState } from "./bridge";
import { loadPdf, PageSurface } from "./pdf";

const host = document.querySelector<HTMLElement>("#app")!;
const report = (error: unknown) => void emitTo("main", "audience-error", String(error));
const surface = new PageSurface(host, report);
const ink = mirrorInk(host, report);
const media = mirrorMedia(host, report);
let revision = -1;
let documentId: string | null = null;
let documentPromise: ReturnType<typeof loadPdf> | undefined;

async function display(state: AudienceState) {
  if (state.revision <= revision) return;
  revision = state.revision;
  ink.select({ id: state.id, page: state.page, split: state.split }, state.black);
  media.select(state.id && !state.black ? { id: state.id, page: state.page, split: state.split } : null);
  surface.clear();
  if (documentId !== state.id) {
    if (documentPromise) void documentPromise.then(pdf => pdf.loadingTask.destroy()).catch(() => {});
    documentId = state.id;
    documentPromise = undefined;
  }
  if (!state.id || state.black) return;
  documentPromise ??= loadPdf(state.id);
  try {
    const pdf = await documentPromise;
    if (revision === state.revision) surface.show(pdf, state.page, state.split ? "left" : "full");
  } catch (error) {
    if (revision === state.revision) {
      documentPromise = undefined;
      report(error);
    }
  }
}

async function start() {
  await Promise.all([ink.start(), media.start()]);
  await listen<AudienceState>("audience-state", event => void display(event.payload));
  await display(await invoke<AudienceState>("audience_state"));
}
void start().catch(report);

const shortcuts = ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "p", "P", "v", "V", "b", "B", ".", "Escape", "F5"];
window.addEventListener("keydown", event => {
  if (event.altKey) return;
  if (event.ctrlKey || event.metaKey) {
    const key = event.key.toLowerCase();
    if (key === "z" || key === "y") {
      event.preventDefault();
      void emitTo("main", "ink-history", key === "y" || event.shiftKey ? "redo" : "undo").catch(report);
    }
    return;
  }
  if (event.key === "F11") {
    event.preventDefault();
    const audience = getCurrentWindow();
    void audience.isFullscreen().then(full => audience.setFullscreen(!full)).catch(report);
  } else if (shortcuts.includes(event.key)) {
    event.preventDefault();
    void emitTo("main", "audience-key", event.key).catch(report);
  }
});
