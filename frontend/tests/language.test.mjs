import assert from "node:assert/strict";
import test from "node:test";
import german from "../locales/de.json" with { type: "json" };
import { layout } from "../layout.ts";
import { languageLocale, refreshLanguages, selectLanguage, tr } from "../i18n.ts";

test("installed packs accept English and legacy German keys and retain placeholders", async t => {
  const previous = ["isTauri", "window", "document", "localStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const pack = (code, translations) => ({ code, name: code, translations });
  const packs = [
    pack("de", { ...german.translations, [german.translations["Open PDF"]]: "Custom file chooser" }),
    pack("en", { "Total duration": "Talk duration" }),
    pack("fr", { [german.translations["Slide {page}"]]: "Diapositive {page}", "Schedule": "Durées" }),
    pack("fr_12", {}),
  ];
  Object.defineProperties(globalThis, {
    isTauri: { value: true, configurable: true },
    window: { value: { __TAURI_INTERNALS__: { invoke: async () => packs } }, configurable: true },
    document: { value: { documentElement: {} }, configurable: true },
    localStorage: { value: { setItem() {} }, configurable: true },
  });
  await refreshLanguages();
  selectLanguage("fr");
  assert.equal(tr("Slide {page}", { page: 2 }), "Diapositive 2");
  assert.equal(tr("Schedule"), "Durées");
  assert.equal(tr("Total duration"), "Talk duration");
  assert.equal(tr("Choose pen color"), "Choose pen color");
  selectLanguage("de");
  assert.equal(tr("Pen"), german.translations.Pen);
  assert.equal(tr("Open PDF"), "Custom file chooser");
  selectLanguage("en");
  assert.equal(tr("Elapsed time"), "Elapsed time");
  selectLanguage("fr_12");
  assert.doesNotThrow(() => new Intl.DateTimeFormat(languageLocale()));
});

test("built-in translations cover interface labels and retain all template fields", () => {
  const values = new Set(Object.keys(german.translations));
  for (const match of layout.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)) {
    if (match[1] !== "MM:SS") assert.ok(values.has(match[1]), match[1]);
  }
  const fields = text => [...new Set(text.match(/\{[a-zA-Z_]\w*\}/g) ?? [])].sort();
  for (const [key, value] of Object.entries(german.translations)) assert.deepEqual(fields(key), fields(value), key);
});
