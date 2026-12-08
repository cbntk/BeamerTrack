import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { DeckHandle, Plan } from "./bridge";
import { Clock, formatTime, signedTime } from "./clock";
import { openPlanEditor } from "./dialogs";
import { el, icon, layout } from "./layout";
import { annotationNotes, loadPdf, PageSurface, type Pdf } from "./pdf";
import { initTheme, resetTheme } from "./theme";

import { createMedia } from "./media";
import { createAnnotations } from "./annotations";
import { createSlideMenu } from "./slide-menu";
import { createSlideSidebar } from "./sidebar";
import { WeightedTimeline } from "./timeline";
import { MonitorBridge } from "./monitor-bridge";
import { bindTranslations, initLanguage, languageLocale, onLanguageChange, selectLanguage, tr } from "./i18n";
import { createPreferences } from "./preferences";

el("app").innerHTML = layout;
bindTranslations(el("app"));
initTheme();
const notes = el<HTMLTextAreaElement>("notes");
const headerTotal = el<HTMLInputElement>("header-total");
const pageJump = el<HTMLInputElement>("page-jump");
const planDialog = el<HTMLDialogElement>("plan-dialog");
const help = el<HTMLDialogElement>("help-dialog");
const clock = new Clock();
let timeOfDay = new Intl.DateTimeFormat(languageLocale(), { hour: "2-digit", minute: "2-digit" });
let pdf: Pdf | undefined;
let plan: Plan | undefined;
let page = 1;
const disabledPages = new Set<number>();
let split = false;
let black = false;
let audienceOpen = false;
let openRevision = 0;
let openingQueue = Promise.resolve();
let committing = false;
let editRevision = 0;
let writtenRevision = 0;
let saveQueue = Promise.resolve();
let saveTimeout: ReturnType<typeof setTimeout>;
let projectionQueue = Promise.resolve();
let projectionRevision = 0;

function message(text: string) {
  el("message").querySelector("span")!.textContent = text;
  el("message").hidden = false;
}
function report(error: unknown) {
  message(tr(error instanceof Error ? error.message : String(error)));
}
const primary = new PageSurface(el("current-pdf"), report);
const next = new PageSurface(el("next-pdf"), report);
const right = new PageSurface(el("right-notes"), report);

const sidebar = createSlideSidebar(drawPage, disabledPages, report);
const slideMenu = createSlideMenu(() => committing ? undefined : plan, toggleSlide, changeTime, changeNote);
const annotations = createAnnotations(report);
const media = createMedia(el("current-pdf"), report);
const actions = { page: navigateTo, seek: (seconds: number) => { clock.seek(seconds); tick(); }, error: report };
const timeline = new WeightedTimeline(el("timeline"), actions);
const monitor = new MonitorBridge(actions);
const preferences = createPreferences({
  hasDeck: () => !!plan && !committing,
  split: () => split, toggleSplit: () => {
    if (!plan || !pdf) return;
    split = !split;
    localStorage.setItem("split:" + (pdf.fingerprints[0] ?? plan.name), String(split));
    rebuildTiming();
    drawPage(page);
  },
  black: () => black, toggleBlack: toggleBlackout,
  monitor: () => void monitor.toggle().catch(report),
  save: exportPlan,
  reset: async () => {
    await monitor.closeIfOpen();
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("split:") || key === "beamertrack.timeline.previewWidth") localStorage.removeItem(key);
    }
    resetTheme();
    sidebar.reset();
    selectLanguage("en");
    if (pdf) {
      const current = pdf;
      const view = (await current.getPage(1)).getViewport({ scale: 1 });
      if (pdf !== current) return;
      split = view.width / view.height > 2.45;
      rebuildTiming();
      drawPage(page);
    }
  },
  openRecent: async path => openDeck(await invoke<DeckHandle>("open_recent_deck", { path })),
  report,
});

function tick() {
  el("wall").textContent = timeOfDay.format(new Date());
  if (!plan) return;
  const s = clock.snapshot(page, preferences.warnings());
  el("elapsed").textContent = formatTime(s.elapsed);
  el("remaining").textContent = formatTime(Math.ceil(s.remaining));
  el("budget").textContent = formatTime(Math.round(s.end - s.start));
  el("slide-position").textContent = `${page} / ${s.count}`;
  el("deviation").textContent = s.finished || s.delta ? signedTime(s.delta) : s.started ? tr("On schedule") : "—";
  el("deviation").dataset.level = s.level;
  el("end-time").textContent = Number.isFinite(s.endTimestamp) ? timeOfDay.format(s.endTimestamp) : "–";
  const pace = el("pace");
  pace.dataset.level = s.level;
  pace.textContent = tr(s.finished ? "Finished" : !s.started ? "Ready" : s.remaining === 0 ? "Time is up"
    : !s.running ? "Paused" : s.delta < 0 ? "Too fast" : s.delta > 0 ? "Too slow" : "On schedule");
  const timer = el<HTMLButtonElement>("timer");
  const caption = tr(s.running ? "Pause" : s.finished ? "Finished" : s.started && s.remaining > 0 ? "Resume" : "Start");
  if (timer.textContent !== caption) {
    timer.innerHTML = icon(s.running ? "pause" : "play");
    timer.append(caption);
  }
  timer.disabled = s.finished || s.remaining <= 0;
  timeline.update(s);
  monitor.update(s);
}

function saveStatus(label: string) {
  const value = tr(label);
  for (const id of ["save-status", "plan-save-status", "quick-save-status"]) el(id).textContent = value;
}

function save() {
  clearTimeout(saveTimeout);
  const run = async () => {
    if (!plan || writtenRevision === editRevision) return;
    const updated = editRevision;
    const id = plan.id;
    saveStatus("Saving …");
    try {
      const result = await invoke<{ location: string; refreshed?: Plan }>("save_plan", { id, pages: plan.pages.map(p => ({ ...p })), totalSeconds: plan.totalSeconds });
      if (plan.id === id) {
        writtenRevision = updated;
        if (result?.refreshed) {
          planDialog.close();
          slideMenu.close();
          Object.assign(plan, result.refreshed);
          writtenRevision = editRevision;
          refreshSchedule();
          drawPage(page);
          message(tr("The .btrack changed on disk. Its latest schedule has been loaded."));
        }
        const label = result?.location === "readonly" ? "The .btrack is read-only. Changes are saved locally."
          : result?.location === "reopen" ? "The .btrack no longer matches this PDF. Reopen the presentation."
          : result?.location === "btrack" ? "Saved to .btrack" : "Saved locally";
        if (result?.location === "reopen" || result?.location === "readonly") message(tr(label));
        if (writtenRevision === editRevision) saveStatus(label);
      }
    } catch (error) {
      saveStatus("Save failed");
      throw error;
    }
  };
  saveQueue = saveQueue.catch(() => {}).then(run);
  return saveQueue;
}

async function exportPlan() {
  if (!plan || committing) return;
  await save();
  const data = { id: plan.id, pages: plan.pages.map(p => ({ ...p })), totalSeconds: plan.totalSeconds };
  const path = await invoke<string | null>("export_plan", { ...data, dialogTitle: tr("Save schedule") });
  if (path) message(tr("Saved schedule and notes: {path}", { path }));
}

function edited() {
  editRevision++;
  saveStatus("Modified");
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => void save().catch(report), 450);
}

function project() {
  if (!plan) return Promise.resolve();
  const state = { id: plan.id, page, black, split };
  const revision = ++projectionRevision;
  projectionQueue = projectionQueue.catch(() => {}).then(async () => {
    if (revision === projectionRevision) await invoke("set_audience_page", state);
  });
  return projectionQueue;
}

function enabledPage(start: number, direction: 1 | -1) {
  const count = plan?.pages.length ?? 0;
  for (let candidate = start; candidate >= 1 && candidate <= count; candidate += direction) {
    if (!disabledPages.has(candidate)) return candidate;
  }
}

// Remote navigation uses PDF page numbers, including Home and End.
function navigateTo(target: number) {
  if (!plan) return;
  const direction = target < page ? -1 : 1;
  const candidate = Math.max(1, Math.min(target, plan.pages.length));
  const destination = enabledPage(candidate, direction) ?? enabledPage(candidate, direction === 1 ? -1 : 1);
  if (destination !== undefined && destination !== page) drawPage(destination);
}

function toggleSlide(number: number) {
  if (!plan || committing) return;
  const slide = plan.pages[number - 1];
  if (!slide.disabled && disabledPages.size + 1 >= plan.pages.length) return;
  slide.disabled = !slide.disabled;
  refreshSchedule();
  edited();
}

function changeTime(number: number, seconds: number) {
  if (!plan || plan.pages[number - 1].seconds === seconds) return;
  plan.pages[number - 1].seconds = seconds;
  rebuildTiming();
  tick();
  edited();
}

function changeNote(number: number, value: string | null) {
  if (!plan) return;
  plan.pages[number - 1].notes = value;
  if (page === number) notes.value = value ?? "";
  edited();
}

function refreshSchedule() {
  if (!plan) return;
  disabledPages.clear();
  plan.pages.forEach((s, i) => { if (s.disabled) disabledPages.add(i + 1); });
  if (disabledPages.size === plan.pages.length) {
    disabledPages.delete(1);
    plan.pages[0].disabled = false;
    message(tr("All slides are disabled. Slide 1 is active for this presentation."));
  }
  rebuildTiming();
  sidebar.refreshDisabled();
  if (disabledPages.has(page)) drawPage(enabledPage(page, 1) ?? enabledPage(page, -1)!);
  else { updateNavigation(); tick(); }
}

function updateNavigation() {
  if (!pdf || !plan) return;
  const following = enabledPage(page + 1, 1);
  el("next-pdf").hidden = following === undefined;
  el("last-slide").hidden = following !== undefined;
  if (following !== undefined) next.show(pdf, following, split ? "left" : "full");
  else next.clear();
  el("next-number").textContent = following === undefined ? "–" : String(following).padStart(2, "0");
  el<HTMLButtonElement>("previous").disabled = enabledPage(page - 1, -1) === undefined;
  el<HTMLButtonElement>("next").disabled = following === undefined && clock.finished;
  sidebar.update(pdf, page, split);
}

function drawPage(step: number) {
  if (!pdf || !plan) return;
  const target = Math.max(1, Math.min(step, plan.pages.length));
  if (disabledPages.has(target)) return;
  page = target;
  document.querySelector<HTMLElement>(".stage-well")!.dataset.slide = String(page);
  const currentPdf = pdf;
  const pageNumber = page;
  const slide = plan.pages[page - 1];
  const count = plan.pages.length;
  const crop = split ? "left" : "full";
  primary.show(pdf, page, crop);
  el("right-notes").hidden = !split;
  if (split) right.show(pdf, page, "right");
  else right.clear();
  notes.value = slide.notes ?? "";
  if (slide.notes === null) {
    void annotationNotes(pdf, page).then(value => {
      if (currentPdf === pdf && pageNumber === page && plan?.pages[page - 1] === slide && slide.notes === null) notes.value = value;
    }).catch(report);
  }
  el("current-number").textContent = String(page).padStart(2, "0");
  pageJump.max = String(count);
  pageJump.value = String(page);
  el("page-count").textContent = `/ ${count}`;
  updateNavigation();
  annotations.show(plan.id, page, split);
  media.show(pdf, plan.id, page, split);
  tick();
  void project().catch(report);
}

function rebuildTiming() {
  if (!plan || !pdf) return;
  const originals = plan.latexPages;
  const automatic = plan.pages.reduce((sum, slide, i) => sum + (originals?.[i].disabled ? 0 : slide.seconds), 0);
  const total = plan.totalSeconds ?? (automatic || plan.pages[0].seconds);
  const weights = plan.pages.map((slide, i) => disabledPages.has(i + 1) ? 0 : slide.seconds);
  clock.configure(weights, total);
  headerTotal.value = String(Number((clock.total / 60).toFixed(2)));
  timeline.setDeck(pdf, weights, split);
  monitor.setDeck(plan.id, weights, split);
}

function openDeck(handle: DeckHandle) {
  const revision = ++openRevision;
  openingQueue = openingQueue.catch(() => {}).then(async () => {
    if (revision !== openRevision) return;
    try {
      await loadDeck(handle, revision);
    } catch (error) {
      if (revision === openRevision) throw error;
    }
  });
  return openingQueue;
}

async function loadDeck(handle: DeckHandle, revision: number) {
  let staged: Pdf | undefined;
  try {
    message(tr("Opening “{name}” …", { name: handle.name }));
    staged = await loadPdf(handle.id);
    // Inspect geometry while the file is staged; the active audience retains
    // its current slide until the new PDF and its private plan are both ready.
    const first = await staged.getPage(1);
    const viewport = first.getViewport({ scale: 1 });
    const metadata = await staged.getMetadata().catch(() => undefined);
    const savedSplit = localStorage.getItem("split:" + (staged.fingerprints[0] ?? handle.name));
    const useSplit = savedSplit === null ? viewport.width / viewport.height > 2.45 : savedSplit === "true";
    if (revision !== openRevision) return;
    // Once activation can replace the native plan, block edits until the
    // matching document is installed. A later selection queues behind this one.
    committing = true;
    document.querySelector<HTMLElement>(".top-actions")!.inert = true;
    planDialog.close();
    slideMenu.close();
    el("workspace").inert = true;
    await save();
    const settings = await invoke<Plan>("activate_deck", { id: handle.id, pageCount: staged.numPages });
    const previous = pdf;
    pdf = staged;
    staged = undefined;
    plan = { ...settings, id: handle.id, name: handle.name };
    disabledPages.clear();
    page = 1;
    black = false;
    media.setBlack(false);
    split = useSplit;
    editRevision = writtenRevision = 0;
    clock.reset();
    el("empty").hidden = true;
    el("workspace").hidden = false;
    el("file-name").textContent = handle.name;
    const info = metadata?.info as { Title?: string } | undefined;
    const title = info?.Title?.trim() || handle.name.replace(/\.pdf$/i, "");
    el("deck-title").textContent = title;
    document.title = title + " · BeamerTrack";
    saveStatus("");
    el("message").hidden = true;
    refreshSchedule();
    headerTotal.disabled = el<HTMLButtonElement>("eject").disabled = false;
    el<HTMLButtonElement>("audience").disabled = el<HTMLButtonElement>("plan").disabled = false;
    drawPage(enabledPage(1, 1)!);
    if (previous) void previous.loadingTask.destroy().catch(report);
    if (settings.legacyPlan) message(tr("Previous local edits are available in Schedule."));
    if (settings.warnings.length) message(settings.warnings.map(warning => tr(warning)).join(" "));
  } finally {
    committing = false;
    document.querySelector<HTMLElement>(".top-actions")!.inert = false;
    preferences.refresh();
    el("workspace").inert = false;
    if (staged) await staged.loadingTask.destroy();
  }
}

async function choose(command: "open_deck" | "open_demo") {
  if (!isTauri()) { message(tr("Start the BeamerTrack desktop app to open a presentation.")); return; }
  const handle = await invoke<DeckHandle | null>(command, command === "open_deck" ? { dialogTitle: tr("Open presentation") } : undefined);
  if (handle) await openDeck(handle);
}

function ejectDeck() {
  const revision = ++openRevision;
  openingQueue = openingQueue.catch(() => {}).then(async () => {
    if (!plan || !pdf || revision !== openRevision) return;
    committing = true;
    el("workspace").inert = true;
    document.querySelector<HTMLElement>(".top-actions")!.inert = true;
    try {
      await save();
      await invoke("eject_deck", { id: plan.id });
      const previous = pdf;
      plan = pdf = undefined;
      black = audienceOpen = split = false;
      page = 1;
      ++projectionRevision;
      clock.reset();
      media.clear();
      annotations.collapse();
      annotations.show(null, 1, false);
      for (const surface of [primary, next, right]) surface.clear();
      slideMenu.close();
      sidebar.clear();
      timeline.setDeck(null, [], false);
      monitor.setDeck(null, [], false);
      editRevision = writtenRevision = 0;
      notes.value = "";
      saveStatus("");
      el("file-name").textContent = tr("No PDF open");
      el("deck-title").textContent = "";
      document.title = "BeamerTrack";
      headerTotal.value = "";
      headerTotal.disabled = true;
      for (const id of ["plan", "audience", "eject"]) el<HTMLButtonElement>(id).disabled = true;
      setAudience(false);
      el("workspace").hidden = true;
      el("empty").hidden = false;
      el<HTMLButtonElement>("demo").focus();
      message(tr("PDF ejected"));
      await previous.loadingTask.destroy();
    } finally {
      committing = false;
      el("workspace").inert = false;
      document.querySelector<HTMLElement>(".top-actions")!.inert = false;
      preferences.refresh();
    }
  });
  return openingQueue;
}

function toggleBlackout() {
  if (!plan) return;
  black = !black;
  media.setBlack(black);
  preferences.refresh();
  void project().catch(report);
}
function setAudience(open: boolean) {
  audienceOpen = open;
  el("audience").querySelector("span")!.textContent = tr(open ? "Close output" : "Present");
  if (!open) { clock.pause(); media.pause(); }
  tick();
}
async function toggleAudience() {
  if (!plan) return;
  const button = el<HTMLButtonElement>("audience");
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (audienceOpen) {
      await invoke("close_audience");
      setAudience(false);
    } else {
      await project();
      await invoke("open_audience", { screen: preferences.screen() });
      setAudience(true);
      clock.start();
      tick();
    }
  } finally {
    button.disabled = false;
  }
}
function toggleTimer() {
  if (clock.running) { clock.pause(); media.pause(); }
  else clock.start();
  tick();
}

function advance() {
  if (!plan) return;
  const following = enabledPage(page + 1, 1);
  if (following !== undefined) drawPage(following);
  else {
    clock.finish();
    media.stop();
    tick();
    el<HTMLButtonElement>("next").disabled = true;
  }
}

function resetClock() {
  clock.reset();
  el<HTMLButtonElement>("next").disabled = false;
  tick();
}

function showPlan() {
  if (!plan || !pdf) return;
  const deck = plan;
  const splitKey = "split:" + (pdf.fingerprints[0] ?? deck.name);
  function replaceSchedule(values: typeof deck.pages, total: number | null) {
    deck.pages = values.map(p => ({ ...p }));
    deck.totalSeconds = total;
    deck.legacyPlan = null;
    refreshSchedule();
    drawPage(page);
    edited();
  }
  openPlanEditor(deck, split, {
    total: () => clock.total, time: changeTime, note: changeNote, toggle: toggleSlide,
    setTotal: value => { deck.totalSeconds = value; rebuildTiming(); tick(); edited(); },
    setSplit: value => {
      split = value;
      localStorage.setItem(splitKey, String(split));
      rebuildTiming();
      drawPage(page);
    },
    restore: () => { if (deck.latexPages) replaceSchedule(deck.latexPages, null); },
    importEdits: () => { if (deck.legacyPlan) replaceSchedule(deck.legacyPlan.pages, deck.legacyPlan.totalSeconds); },
  });
}

async function keyboard(key: string) {
  if (committing) return;
  if (key === "F1") { if (!help.open) help.showModal(); return; }
  if (!plan) return;
  switch (key.toLowerCase()) {
    case "arrowright": case "arrowdown": case "pagedown": advance(); break;
    case "arrowleft": case "arrowup": case "pageup": navigateTo(page - 1); break;
    case "home": navigateTo(1); break;
    case "end": navigateTo(plan.pages.length); break;
    case "p": toggleTimer(); break;
    case "v": media.playOrToggle(true); break;
    case " ": if (!media.playOrToggle()) toggleTimer(); break;
    case "g": sidebar.toggle(); break;
    case "t": await monitor.toggle(); break;
    case "f5": await toggleAudience(); break;
    case "b": case ".": toggleBlackout(); break;
    case "escape":
      if (annotations.collapse()) return;
      if (black) toggleBlackout();
      else if (audienceOpen) await toggleAudience();
      break;
  }
}

notes.addEventListener("input", () => {
  if (!plan) return;
  plan.pages[page - 1].notes = notes.value;
  edited();
});
notes.addEventListener("blur", () => void save().catch(report));
document.querySelectorAll<HTMLButtonElement>("[data-open]").forEach(b => b.onclick = () => void choose("open_deck").catch(report));
document.querySelectorAll<HTMLButtonElement>(".close-dialog").forEach(b => b.onclick = () => b.closest("dialog")?.close());
el("eject").onclick = () => void ejectDeck().catch(report);
el("demo").onclick = () => void choose("open_demo").catch(report);
el("audience").onclick = () => void toggleAudience().catch(report);
el("timer").onclick = toggleTimer;
el("reset").onclick = resetClock;
el("previous").onclick = () => navigateTo(page - 1);
el("next").onclick = advance;
el("monitor").onclick = () => void monitor.toggle().catch(report);
el("plan").onclick = showPlan;
el("dismiss").onclick = () => { el("message").hidden = true; };
el("export-latex").onclick = () => void invoke<boolean>("export_latex_package", { dialogTitle: tr("Save LaTeX package") }).then(saved => {
  if (saved) message(tr("LaTeX package saved."));
}).catch(report);
headerTotal.onchange = () => {
  if (!plan || committing) return;
  const minutes = headerTotal.valueAsNumber;
  if (!Number.isFinite(minutes) || minutes <= 0 || !headerTotal.checkValidity()) {
    headerTotal.value = String(Number((clock.total / 60).toFixed(2)));
    return;
  }
  plan.totalSeconds = minutes * 60;
  edited();
  rebuildTiming();
  tick();
};
pageJump.onchange = () => {
  if (Number.isInteger(pageJump.valueAsNumber)) drawPage(pageJump.valueAsNumber);
  pageJump.value = String(page);
};
for (const input of [headerTotal, pageJump]) {
  input.onfocus = () => input.select();
  input.onkeydown = event => {
    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
  };
}
window.addEventListener("keydown", event => {
  if (event.defaultPrevented || committing || document.querySelector(".toolbar-popover:not([hidden])")) return;
  const key = event.key.toLowerCase();
  const inDialog = document.querySelector("dialog[open]");
  const editing = event.target instanceof Element && !!event.target.closest('input, textarea, select, [contenteditable="true"]');
  if (event.altKey) return;
  if (event.ctrlKey || event.metaKey) {
    if (inDialog || !["o", "s", "r"].includes(key)) return;
    if (key === "r" && editing) return;
    event.preventDefault();
    if (key === "o") void choose("open_deck").catch(report);
    if (key === "s") void exportPlan().catch(report);
    if (key === "r") resetClock();
    return;
  }
  if (inDialog || editing || (key === " " && event.target instanceof HTMLButtonElement && !event.target.closest("#slide-list"))) return;
  if (!["arrowright", "arrowdown", "pagedown", "arrowleft", "arrowup", "pageup", "home", "end", "p", " ", "g", "t", "v", "f5", "f1", "b", ".", "escape"].includes(key)) return;
  event.preventDefault();
  void keyboard(event.key).catch(report);
});

async function startNative() {
  await Promise.all([
    monitor.listen(),
    listen<DeckHandle>("deck-selected", e => void openDeck(e.payload).catch(report)),
    listen<string>("deck-error", e => report(e.payload)),
    listen<boolean>("audience-open", e => setAudience(e.payload)),
    listen<string>("audience-key", e => void keyboard(e.payload).catch(report)),
    listen<string>("audience-error", e => report(e.payload)),
    getCurrentWindow().onCloseRequested(async event => {
      (document.activeElement as HTMLElement | null)?.blur();
      try { await save(); }
      catch (error) { event.preventDefault(); report(error); }
    }),
  ]);
  const revision = openRevision;
  const initial = await invoke<DeckHandle | null>("startup_deck");
  if (initial && revision === openRevision) await openDeck(initial);
}
tick();
setInterval(tick, 250);
onLanguageChange(() => {
  if (!plan) el("file-name").textContent = tr("No PDF open");
  timeOfDay = new Intl.DateTimeFormat(languageLocale(), { hour: "2-digit", minute: "2-digit" });
  el("audience").querySelector("span")!.textContent = tr(audienceOpen ? "Close output" : "Present");
  tick();
});
void initLanguage().catch(report);
if (isTauri()) void startNative().catch(report);
