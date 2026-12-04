import { invoke, isTauri } from "@tauri-apps/api/core";
import { bindTranslations, languageCode, languages, onLanguageChange, refreshLanguages, selectLanguage, tr } from "./i18n";
import { el, icon } from "./layout";
import projectLicense from "../LICENSE?raw";
import thirdPartyNotices from "../THIRD_PARTY_NOTICES.md?raw";
import { version } from "../package.json";
import "./preferences.css";

interface PreferencesActions {
  split(): boolean;
  toggleSplit(): void;
  black(): boolean;
  toggleBlack(): void;
  hasDeck(): boolean;
  monitor(): void;
  save(): Promise<void>;
  reset(): Promise<void>;
  openRecent(path: string): Promise<void>;
  report(error: unknown): void;
}
interface Warnings { enabled: boolean; warning: number; critical: number }
const defaults: Warnings = { enabled: true, warning: 15, critical: 60 };
const warningKey = "beamertrack.warnings";
const screenKey = "beamertrack.output-screen";

function valid(values: Warnings) {
  return typeof values?.enabled === "boolean" && Number.isInteger(values.warning) && Number.isInteger(values.critical)
    && values.warning >= 1 && values.warning < values.critical && values.critical <= 86400;
}

function readWarnings(): Warnings {
  try {
    const saved = JSON.parse(localStorage.getItem(warningKey) || "null");
    if (valid(saved)) return saved;
  } catch { /* Older or invalid preferences use the defaults. */ }
  return defaults;
}

function dialog(id: string, title: string, content: string, footer = "") {
  const box = document.createElement("dialog");
  box.id = id;
  box.className = "pref-dialog";
  box.setAttribute("aria-labelledby", id + "-title");
  box.innerHTML = `<div class="dialog-heading"><h2 id="${id}-title">${title}</h2><button class="icon-button" data-dismiss aria-label="Close" title="Close">${icon("close")}</button></div><div class="pref-content">${content}</div>${footer && '<div class="dialog-actions">' + footer + '</div>'}`;
  box.querySelectorAll<HTMLButtonElement>("[data-dismiss]").forEach(b => b.onclick = () => box.close());
  bindTranslations(box);
  el("app").append(box);
  return box;
}

export function createPreferences(actions: PreferencesActions) {
  let warnings = readWarnings();
  let selectedScreen = localStorage.getItem(screenKey);
  const settings = el("settings-menu");
  const recent = el("recent-menu");
  const settingsButton = el<HTMLButtonElement>("settings");
  const recentButton = el<HTMLButtonElement>("recent");
  let openMenu: HTMLElement | null = null;
  let revision = 0;
  let inScreens = false;

  function close(restoreFocus = false) {
    const opener = openMenu === recent ? recentButton : settingsButton;
    ++revision;
    if (openMenu) openMenu.hidden = true;
    openMenu = null;
    inScreens = false;
    recentButton.setAttribute("aria-expanded", "false");
    settingsButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) opener.focus();
  }

  function run(action: () => void | Promise<void>) {
    close(true);
    void Promise.resolve().then(action).catch(actions.report);
  }

  function menuButton(parent: HTMLElement, label: string, action: () => void, id?: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    button.onclick = action;
    if (id) button.id = id;
    parent.append(button);
    return button;
  }
  function separator(node: HTMLElement) { node.append(document.createElement("hr")); }

  const warningBox = dialog("warnings-dialog", "Warning thresholds", `
    <p>Thresholds apply in both directions: too fast and too slow. The deviation is measured from the current slide’s target time window.</p>
    <label class="pref-check"><input id="warnings-off" type="checkbox">Disable timing warnings</label>
    <label class="pref-field"><span>Yellow warning from</span><span><input id="warning-seconds" type="number" min="1" max="86400" required> s</span></label>
    <label class="pref-field"><span>Red / critical from</span><span><input id="critical-seconds" type="number" min="1" max="86400" required> s</span></label>
    <p id="warnings-preview"></p><p id="warnings-error" role="alert" hidden>Red must begin at a greater deviation than yellow.</p>`,
    '<button id="warnings-default">Defaults</button><button data-dismiss>Cancel</button><button id="warnings-apply" class="primary">Apply</button>');
  const off = el<HTMLInputElement>("warnings-off");
  const yellow = el<HTMLInputElement>("warning-seconds");
  const red = el<HTMLInputElement>("critical-seconds");
  function draft() { return { enabled: !off.checked, warning: yellow.valueAsNumber, critical: red.valueAsNumber }; }
  function validate() {
    const values = draft();
    const okay = valid(values);
    el<HTMLButtonElement>("warnings-apply").disabled = !okay;
    el("warnings-error").hidden = okay;
    el("warnings-preview").textContent = values.enabled
      ? okay ? tr("Below {warning} s: green · From {warning} s: yellow · From {critical} s: red\nSettings are saved for all presentations.", { warning: values.warning, critical: values.critical }) : ""
      : tr("Timing warnings disabled.");
  }
  function fillWarnings(values: Warnings) {
    off.checked = !values.enabled;
    yellow.value = String(values.warning);
    red.value = String(values.critical);
    validate();
  }
  warningBox.oninput = validate;
  el("warnings-default").onclick = () => fillWarnings(defaults);
  el("warnings-apply").onclick = () => {
    const values = draft();
    if (!valid(values)) return;
    localStorage.setItem(warningKey, JSON.stringify(values));
    warnings = values;
    warningBox.close();
  };

  const langBox = dialog("language-dialog", "Languages", `
    <label class="pref-field"><span>Language</span><select id="language-select"></select></label>
    <button id="import-language">${icon("file")}Add language pack …</button>
    <button id="language-folder">${icon("folder")}Open languages folder</button><p class="pref-error" id="language-error" role="alert" hidden></p>`);
  const select = el<HTMLSelectElement>("language-select");
  function fillLanguages() {
    select.replaceChildren(...languages().map(pack => new Option(pack.name, pack.code)));
    select.value = languageCode();
  }
  function languageError(error: unknown) {
    const target = el("language-error");
    target.textContent = tr(error instanceof Error ? error.message : String(error));
    target.hidden = false;
  }
  select.onchange = () => selectLanguage(select.value);
  const globe = menuButton(el("language-control"), "", () => {
    close();
    fillLanguages();
    el("language-error").hidden = true;
    langBox.showModal();
    void refreshLanguages().then(fillLanguages).catch(languageError);
  }, "language");
  globe.removeAttribute("role");
  globe.innerHTML = icon("globe");
  function labelGlobe() {
    globe.title = tr("Manage languages");
    globe.setAttribute("aria-label", globe.title);
  }
  labelGlobe();
  el("import-language").onclick = () => {
    el("language-error").hidden = true;
    void invoke<string | null>("import_language", { dialogTitle: tr("Import language pack") }).then(async code => {
      if (!code) return;
      await refreshLanguages();
      selectLanguage(code);
      fillLanguages();
    }).catch(languageError);
  };
  el("language-folder").onclick = () => void invoke("show_languages_folder").catch(languageError);

  const about = dialog("about-dialog", "About BeamerTrack", `
    <div class="about-brand"><img src="/beamertrack.svg" alt="" width="38" height="38"><strong>BeamerTrack ${version}</strong></div>
    <div class="about-tabs"><button data-about="project">Project</button><button data-about="licence">0BSD license</button><button data-about="notices">Third parties</button></div>
    <div id="about-project"><p>Copyright 2026 BeamerTrack contributors.</p><p>Zero-Clause BSD License</p><p>github.com/cbntk/BeamerTrack</p></div>
    <pre id="about-text" tabindex="0" hidden></pre>`);
  function showAboutTab(name: string) {
    about.querySelectorAll<HTMLButtonElement>("[data-about]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.about === name)));
    el("about-project").hidden = name !== "project";
    el("about-text").hidden = name === "project";
    el("about-text").textContent = name === "licence" ? projectLicense : name === "notices" ? thirdPartyNotices : "";
  }
  about.querySelectorAll<HTMLButtonElement>("[data-about]").forEach(button => button.onclick = () => showAboutTab(button.dataset.about!));
  const resetBox = dialog("reset-dialog", "Reset app settings",
    "<p>Reset all app settings and the recent PDFs list? PDFs, schedules, and language packs will be kept.</p><p id=reset-error class=pref-error role=alert hidden></p>",
    '<button data-dismiss autofocus>Cancel</button><button id="reset-confirm">Reset app settings</button>');
  const confirm = el<HTMLButtonElement>("reset-confirm");
  confirm.onclick = () => {
    confirm.disabled = true;
    void (async () => {
      if (isTauri()) {
        await invoke("clear_recent_decks");
        await invoke("move_audience", { screen: null });
      }
      localStorage.removeItem(warningKey);
      localStorage.removeItem(screenKey);
      warnings = defaults;
      selectedScreen = null;
      await actions.reset();
      resetBox.close();
      refresh();
    })().catch(error => {
      el("reset-error").textContent = error instanceof Error ? error.message : String(error);
      el("reset-error").hidden = false;
    }).finally(() => { confirm.disabled = false; });
  };

  const mainItems = document.createElement("div");
  const screenItems = document.createElement("div");
  settings.append(mainItems, screenItems);
  function item(id: string, label: string, action: () => void | Promise<void>) {
    const button = menuButton(mainItems, "", () => run(action), id);
    const [caption, shortcut] = tr(label).split(/\s{2,}/);
    button.textContent = caption;
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      button.append(key);
    }
    return button;
  }
  function listSettings() {
    inScreens = false;
    mainItems.hidden = false;
    screenItems.hidden = true;
    mainItems.replaceChildren();
    item("open-warnings", "Configure timing warnings …", () => { fillWarnings(warnings); warningBox.showModal(); });
    separator(mainItems);
    const split = item("notes-right", "Beamer notes to the right of the slide", actions.toggleSplit);
    split.setAttribute("role", "menuitemcheckbox");
    split.setAttribute("aria-checked", String(actions.split()));
    split.disabled = !actions.hasDeck();
    const screens = item("output-screen", "Output screen", () => {});
    screens.setAttribute("aria-haspopup", "menu");
    screens.insertAdjacentHTML("beforeend", icon("next"));
    screens.onclick = () => void listScreens().catch(actions.report);
    item("monitor-menu", "Show / hide time monitor     T", actions.monitor).disabled = !actions.hasDeck();
    const black = item("black", "Black screen / restore     B", actions.toggleBlack);
    black.setAttribute("role", "menuitemcheckbox");
    black.setAttribute("aria-checked", String(actions.black()));
    black.disabled = !actions.hasDeck();
    separator(mainItems);
    item("save-plan-menu", "Save schedule and notes     Ctrl+S", actions.save).disabled = !actions.hasDeck();
    item("help", "Shortcuts and timing", () => el<HTMLDialogElement>("help-dialog").showModal());
    separator(mainItems);
    item("open-reset", "Reset app settings…", () => { el("reset-error").hidden = true; resetBox.showModal(); });
    item("about", "About BeamerTrack", () => { showAboutTab("project"); about.showModal(); });
  }

  async function listScreens() {
    inScreens = true;
    const generation = ++revision;
    mainItems.hidden = true;
    screenItems.hidden = false;
    screenItems.replaceChildren();
    const back = menuButton(screenItems, tr("Output screen"), () => { ++revision; listSettings(); el("output-screen").focus(); });
    back.className = "pref-back";
    back.insertAdjacentHTML("afterbegin", icon("prev"));
    separator(screenItems);
    back.focus();
    const screens = isTauri() ? await invoke<Array<{ id: string; label: string }>>("output_screens") : [];
    if (generation !== revision) return;
    const active = screens.some(s => s.id === selectedScreen) ? selectedScreen : null;
    for (const screen of [{ id: null, label: tr("Automatic: second screen") }, ...screens]) {
      const button = menuButton(screenItems, screen.label, () => run(async () => {
        if (isTauri()) await invoke("move_audience", { screen: screen.id });
        selectedScreen = screen.id;
        if (selectedScreen) localStorage.setItem(screenKey, selectedScreen);
        else localStorage.removeItem(screenKey);
      }));
      button.setAttribute("role", "menuitemradio");
      button.setAttribute("aria-checked", String(screen.id === active));
    }
  }

  async function listRecent() {
    const generation = revision;
    recent.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = tr("Recently opened");
    recent.append(heading);
    const paths = isTauri() ? await invoke<string[]>("recent_decks") : [];
    if (generation !== revision) return;
    if (!paths.length) menuButton(recent, tr("No recently opened PDFs"), () => {}).disabled = true;
    for (const path of paths) {
      const button = menuButton(recent, path.split(/[\\/]/).pop() || path, () => run(() => actions.openRecent(path)));
      button.title = path;
    }
    separator(recent);
    menuButton(recent, tr("Clear list"), () => run(async () => { await invoke("clear_recent_decks"); })).disabled = !paths.length;
    focusFirst();
  }

  function focusFirst() { openMenu?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus(); }
  function open(menu: HTMLElement) {
    const alreadyOpen = openMenu === menu;
    close();
    if (alreadyOpen) return;
    openMenu = menu;
    menu.hidden = false;
    (menu === recent ? recentButton : settingsButton).setAttribute("aria-expanded", "true");
    if (menu === recent) void listRecent().catch(actions.report);
    else { listSettings(); focusFirst(); }
  }
  for (const [button, menu] of [[settingsButton, settings], [recentButton, recent]] as const) {
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-labelledby", button.id);
    button.setAttribute("aria-controls", menu.id);
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.onclick = () => open(menu);
    button.onkeydown = event => {
      if (event.key === "ArrowDown" && !openMenu) {
        event.preventDefault();
        event.stopPropagation();
        open(menu);
      }
    };
  }
  document.addEventListener("pointerdown", event => {
    if (openMenu && event.target instanceof Node && !openMenu.parentElement?.contains(event.target)) close();
  });
  document.addEventListener("focusin", event => {
    if (openMenu && event.target instanceof Node && !openMenu.parentElement?.contains(event.target)) close();
  });
  window.addEventListener("keydown", event => {
    if (!openMenu) return;
    if (event.key === "Tab") { close(true); return; }
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); close(true); return; }
    if (event.key === "ArrowRight" && document.activeElement?.id === "output-screen") { event.preventDefault(); void listScreens().catch(actions.report); return; }
    if (event.key === "ArrowLeft" && inScreens) { event.preventDefault(); ++revision; listSettings(); el("output-screen").focus(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(openMenu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")).filter(b => b.offsetHeight);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const movement: Record<string, number> = {
      ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1,
    };
    const next = movement[event.key];
    items[(next + items.length) % items.length]?.focus();
  }, true);

  function refresh() {
    if (!inScreens) listSettings();
  }
  onLanguageChange(() => { labelGlobe(); fillLanguages(); refresh(); if (warningBox.open) validate(); });
  refresh();
  return { warnings: () => warnings, screen: () => selectedScreen, refresh };
}
