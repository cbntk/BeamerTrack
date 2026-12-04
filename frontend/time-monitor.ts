import { emitTo, listen } from "@tauri-apps/api/event";
import { formatTime, signedTime, type TimingSnapshot } from "./clock";
import { initLanguage, languageLocale, onLanguageChange, tr } from "./i18n";
import type { MonitorAction, MonitorState } from "./monitor-bridge";
import { loadPdf, type Pdf } from "./pdf";
import { WeightedTimeline } from "./timeline";

const host = document.getElementById("app")!;
host.className = "floating-time-monitor";
host.innerHTML = `<header><h1></h1><span class="monitor-status"></span></header>
  <dl class="monitor-metrics"></dl><div class="monitor-timeline"></div>`;
const status = host.querySelector<HTMLElement>(".monitor-status")!;
const labels = ["Elapsed", "Remaining", "Deviation", "Slide position", "Expected finish"];
const metrics = labels.map(() => {
  const block = document.createElement("div");
  const name = document.createElement("dt");
  const value = document.createElement("dd");
  value.textContent = "—";
  block.append(name, value);
  host.querySelector("dl")!.append(block);
  return { name, value };
});
let generation = -1;
let revision = -1;
let id: string | null = null;
let documentPromise: Promise<Pdf> | undefined;
let snapshot: TimingSnapshot | undefined;
const report = (error: unknown) => void emitTo("main", "monitor-error", String(error));
function send(kind: MonitorAction["kind"], value: number) {
  if (id) void emitTo("main", "monitor-action", { kind, id, generation, value }).catch(report);
}
const timeline = new WeightedTimeline(host.querySelector(".monitor-timeline")!, {
  page: value => send("page", value), seek: value => send("seek", value), error: report,
});

function refresh() {
  const state = snapshot;
  if (!state) return;
  const pace = state.finished ? "Finished" : !state.started ? "Ready"
    : state.elapsed >= state.total ? "Time is up" : !state.running ? "Paused"
    : state.status === "fast" ? "Too fast" : state.status === "slow" ? "Too slow" : "On schedule";
  status.textContent = tr(pace);
  host.dataset.level = state.level;
  metrics[0].value.textContent = formatTime(state.elapsed);
  metrics[1].value.textContent = formatTime(Math.ceil(state.remaining));
  metrics[2].value.textContent = state.finished || state.delta ? signedTime(state.delta) : state.started ? tr("On schedule") : "—";
  metrics[3].value.textContent = `${state.page} / ${state.count}`;
  const endTime = new Date(state.endTimestamp);
  metrics[4].value.textContent = Number.isFinite(endTime.getTime())
    ? endTime.toLocaleTimeString(languageLocale(), { hour: "2-digit", minute: "2-digit" }) : "—";
  timeline.update(state);
}

function translate() {
  document.title = tr("BeamerTrack · Time monitor");
  host.querySelector("h1")!.textContent = tr("Time monitor");
  metrics.forEach(({ name }, i) => { name.textContent = tr(labels[i]); });
  refresh();
}

async function receive(state: MonitorState) {
  if (state.revision <= revision) return;
  revision = state.revision;
  document.documentElement.dataset.theme = state.theme === "light" ? "light" : "dark";
  snapshot = state.snapshot;
  const deck = state.deck;
  if (deck) {
    generation = state.generation;
    if (deck.id !== id) {
      if (documentPromise) void documentPromise.then(pdf => pdf.loadingTask.destroy()).catch(() => {});
      id = deck.id;
      documentPromise = undefined;
    }
    timeline.setDeck(null, deck.weights, deck.split);
  }
  refresh();
  if (deck && id) {
    documentPromise ??= loadPdf(id);
    try {
      const pdf = await documentPromise;
      if (state.generation === generation) {
        timeline.setDeck(pdf, deck.weights, deck.split);
        refresh();
      }
    } catch (error) {
      if (state.generation === generation) {
        documentPromise = undefined;
        report(error);
      }
    }
  }
}

async function start() {
  await initLanguage();
  translate();
  onLanguageChange(translate);
  await listen<MonitorState>("monitor-state", event => void receive(event.payload).catch(report));
  await emitTo("main", "monitor-ready", null);
}
window.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  if (event.key.toLowerCase() === "t" || event.key === "Escape") {
    event.preventDefault();
    void emitTo("main", "monitor-toggle", null).catch(report);
  } else if (snapshot) {
    const targets: Record<string, number> = {
      ArrowLeft: snapshot.page - 1, PageUp: snapshot.page - 1,
      ArrowRight: snapshot.page + 1, PageDown: snapshot.page + 1,
      Home: 1, End: snapshot.count,
    };
    if (event.key in targets) { event.preventDefault(); send("page", targets[event.key]); }
  }
});
void start().catch(report);
