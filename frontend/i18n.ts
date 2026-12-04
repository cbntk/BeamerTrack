import { invoke, isTauri } from "@tauri-apps/api/core";
import german from "./locales/de.json" with { type: "json" };

interface LanguagePack {
  code: string;
  name: string;
  translations: Record<string, string>;
}

const englishKeys = new Map(Object.entries(german.translations).map(([key, value]) => [value, key]));
const english: LanguagePack = { code: "en", name: "English", translations: {} };
const storageKey = "beamertrack.language";
let packs: LanguagePack[] = [english, german];
let active: LanguagePack = english;
const listeners = new Set<() => void>();

export function tr(key: string, values: Record<string, string | number> = {}): string {
  const entries = active.translations;
  const fallback = packs.find(pack => pack.code === "en")?.translations ?? {};
  const translation = Object.hasOwn(entries, key) ? entries[key]
    : Object.hasOwn(fallback, key) ? fallback[key] : key;
  return translation.replace(/\{(\w+)\}/g, (original, name: string) => Object.hasOwn(values, name) ? String(values[name]) : original);
}

export function languageCode() { return active.code; }
export function languageLocale() {
  // Imported pack identifiers may be valid for BeamerTrack but not for Intl.
  try { return Intl.getCanonicalLocales(active.code.replace("_", "-"))[0]; }
  catch { return "en"; }
}
export function onLanguageChange(callback: () => void) { listeners.add(callback); }
export function languages() { return packs; }

export function selectLanguage(code: string) {
  active = packs.find(pack => pack.code === code) ?? english;
  localStorage.setItem(storageKey, active.code);
  document.documentElement.lang = active.code.replace("_", "-");
  listeners.forEach(callback => callback());
}

export async function refreshLanguages() {
  if (!isTauri()) return;
  const installed = await invoke<LanguagePack[]>("list_languages");
  packs = installed.map(pack => {
    // Older packs used German source strings as keys. Translate these keys in
    // memory, retaining the installed files and any explicit English-key edits.
    const normalized = { ...pack.translations };
    for (const [source, value] of Object.entries(pack.translations)) {
      const key = englishKeys.get(source);
      if (!key || key === source) continue;
      const bundled: Record<string, string> = german.translations;
      const base = pack.code === "en" ? key : pack.code === "de" ? bundled[key] : undefined;
      // The native loader fills gaps in built-in packs with bundled values.
      // An old, user-edited German key still overrides such a default.
      if (!Object.hasOwn(normalized, key) || normalized[key] === base) normalized[key] = value;
    }
    return { ...pack, translations: normalized };
  });
}

export async function initLanguage() {
  await refreshLanguages();
  selectLanguage(localStorage.getItem(storageKey) ?? english.code);
  window.addEventListener("storage", event => {
    if ((event.key === storageKey || event.key === null) && (event.newValue ?? english.code) !== active.code) {
      void refreshLanguages().then(() => selectLanguage(localStorage.getItem(storageKey) ?? english.code));
    }
  });
}

// Bind literal interface copy once, before inserting slide titles, filenames or notes.
// Updating the original text nodes leaves handlers, input values and selection intact.
export function bindTranslations(root: HTMLElement) {
  const updates: Array<() => void> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const source = node.textContent ?? "";
    if (!source.trim() || node.parentElement?.closest("code, [data-no-translate]")) continue;
    if (!Object.hasOwn(german.translations, source.trim())) continue;
    const target = node;
    updates.push(() => { target.textContent = source.replace(source.trim(), () => tr(source.trim())); });
  }
  for (const element of root.querySelectorAll<HTMLElement>("[aria-label],[title],[placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const source = element.getAttribute(attribute);
      if (source && Object.hasOwn(german.translations, source)) updates.push(() => element.setAttribute(attribute, tr(source)));
    }
  }
  const update = () => updates.forEach(fn => fn());
  onLanguageChange(update);
  update();
}
