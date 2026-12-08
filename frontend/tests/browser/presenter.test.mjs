import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { preview } from "vite";
import german from "../../locales/de.json" with { type: "json" };

async function openDemo(t) {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const buffer = await readFile(new URL("../../../demo/demo.pdf", import.meta.url));

  // Exercise the shipped UI and PDF renderer. Only the native file chooser,
  // window events and the backend response are replaced for this browser.
  const source = await readFile(new URL("../../../demo/demo.btrack", import.meta.url), "utf8");
  const plan = source.trim().split("\n").map(line => {
    const { seconds, notes_tex_hex } = JSON.parse(line);
    return { seconds, notes: Buffer.from(notes_tex_hex, "hex").toString() };
  });
  assert.equal(plan.length, 6);
  await page.addInitScript(({ pdf, german, pages }) => {
    window.isTauri = true;
    let callback = 0;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => ++callback,
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "plugin:event|listen": return args.handler;
          case "list_languages": return [german, { code: "en", name: "English", translations: {} }];
          case "open_demo": return { id: "demo", name: "demo.pdf" };
          case "page_media": return [];
          case "save_plan":
            window.savedNotes = args.pages.map(p => p.notes);
            window.savedPlan = structuredClone(args);
            return { location: "btrack" };
          case "eject_deck": window.ejected = args.id; return;
          case "get_pdf": return Uint8Array.from(atob(pdf), char => char.charCodeAt(0)).buffer;
          case "activate_deck": return { pages: structuredClone(window.savedPlan?.pages ?? pages), latexPages: structuredClone(pages), totalSeconds: window.savedPlan?.totalSeconds ?? null, warnings: [], source: "LaTeX schedule" };
          default: return null;
        }
      },
    };
  }, { pdf: buffer.toString("base64"), german, pages: plan });

  await page.goto(server.resolvedUrls.local[0]);
  await page.click("#demo");
  await page.waitForSelector("#slide-list canvas");
  return { page, plan, errors };
}

test("the webview context menu is suppressed in every window", async t => {
  const { page } = await openDemo(t);
  for (const [view, target] of [["", "#notes"], ["monitor", ".monitor-timeline"], ["audience", "html.audience #app"]]) {
    if (view) await page.goto(new URL("?view=" + view, page.url()).href);
    await page.evaluate(() => {
      window.addEventListener("contextmenu", e => { window.menuPrevented = e.defaultPrevented; }, { once: true });
    });
    await page.locator(target).click({ button: "right" });
    assert.equal(await page.evaluate(() => window.menuPrevented), true, view || "presenter");
  }
});

test("presenter controls work together on the bundled PDF", { timeout: 45_000 }, async t => {
  const { page, plan, errors } = await openDemo(t);
  const theme = page.locator("#theme-control");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  const systemIcon = await theme.innerHTML();
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await theme.innerHTML(), systemIcon);
  await theme.click();
  const darkIcon = await theme.innerHTML();
  await theme.click();
  const lightIcon = await theme.innerHTML();
  await theme.click();
  assert.equal(new Set([systemIcon, darkIcon, lightIcon]).size, 3);
  assert.equal(await theme.innerHTML(), systemIcon);
  await page.click("#overview");
  assert.equal(await page.locator("#slides-sidebar").isVisible(), false);
  await page.click("#overview");
  await page.click("#slide-list button:nth-child(2)");
  assert.equal(await page.inputValue("#notes"), plan[1].notes);

  for (const id of ["timer", "reset"]) {
    assert.equal(await page.locator("#" + id).evaluate(node => !!node.closest(".timing")), true);
  }
  await page.fill("#header-total", "7");
  await page.press("#header-total", "Enter");
  assert.equal(await page.textContent("#budget"), "02:35");
  await page.click("#plan");
  await page.locator("#plan-rows textarea").nth(1).fill("Another note");
  await page.click("#restore-latex");
  await page.keyboard.press("Escape");
  assert.equal(await page.inputValue("#notes"), plan[1].notes);
  assert.equal(await page.textContent("#budget"), "02:00");

  await page.click("#ink-pen");
  assert.equal(await page.getAttribute("#ink-pen", "aria-pressed"), "true");
  // Hovering a selected tool must preserve its selection color in light mode.
  await page.emulateMedia({ colorScheme: "light" });
  await page.hover("#ink-pen");
  await page.waitForFunction(() => {
    const timer = document.getElementById("timer");
    const tool = document.getElementById("ink-pen");
    return document.documentElement.dataset.theme === "light"
      && getComputedStyle(tool).backgroundColor === getComputedStyle(timer).backgroundColor;
  });
  await page.click("#expand-stage");
  assert.equal(await page.locator(".workgrid .side").isVisible(), false);
  await page.keyboard.press("Escape");
  const segments = await page.locator(".timeline-pages").boundingBox();
  await page.mouse.move(segments.x + segments.width * 0.6, segments.y + 8);
  await page.waitForSelector(".timeline-preview canvas");
  assert.equal(await page.locator(".timeline-preview span").textContent(), "4 / 6");

  await page.click("#settings");
  await page.click("#open-warnings");
  assert.equal(await page.locator("#warnings-dialog").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.textContent("#plan"), "Schedule");
  await page.click("#language");
  await page.selectOption("#language-select", "de");
  assert.equal(await page.textContent("#plan"), german.translations.Schedule);
  await page.selectOption("#language-select", "en");
  await page.keyboard.press("Escape");
  assert.equal(await page.textContent("#plan"), "Schedule");
  await page.fill("#notes", "Edit before ejecting");
  await page.click("#eject");
  await page.waitForSelector("#empty");
  assert.equal(await page.locator("#workspace").isVisible(), false);
  assert.equal(await page.locator("#eject").isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => [window.savedNotes[1], window.ejected]), ["Edit before ejecting", "demo"]);
  assert.equal(await page.locator("#slide-list canvas").count(), 0);
  await page.click("#demo");
  await page.waitForSelector("#current-pdf canvas");
  assert.equal(await page.locator("#eject").isDisabled(), false);
  await page.click("#language");
  await page.selectOption("#language-select", "de");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "de");
  assert.equal(await page.textContent("#plan"), german.translations.Schedule);
  assert.deepEqual(errors, []);
});

test("slides can be skipped and restored during a timed presentation", { timeout: 45_000 }, async t => {
  const { page, errors } = await openDemo(t);
  const thumb = number => page.locator("#slide-list button").nth(number - 1);
  const menuItem = page.locator("#slide-toggle");
  const segments = page.locator(".timeline-pages button");
  async function toggle(number, label) {
    // aria-disabled prevents selecting the slide, but its context menu remains available.
    await thumb(number).click({ button: "right", force: true });
    assert.equal(await menuItem.textContent(), label);
    await menuItem.click();
  }

  await toggle(2, "Disable slide");
  assert.equal(await thumb(2).getAttribute("aria-disabled"), "true");
  assert.equal(await page.textContent(".timeline-labels span:last-child"), "05:25");
  assert.equal(await page.textContent("#budget"), "00:16");
  assert.equal(await page.textContent("#next-number"), "03");
  assert.equal(await segments.count(), 5);
  assert.equal(await segments.nth(1).getAttribute("aria-label"), "Slide 3");
  await page.click("#next");
  assert.equal(await page.inputValue("#page-jump"), "3");
  await page.click("#previous");
  assert.equal(await page.inputValue("#page-jump"), "1");

  await page.fill("#header-total", "25");
  await page.press("#header-total", "Enter");
  await page.click("#plan");
  assert.equal(await page.locator("#plan-rows tr").nth(0).locator("td").nth(2).textContent(), "01:13");
  assert.equal(await page.locator("#plan-rows tr").nth(1).locator("td").nth(2).textContent(), "–");
  await page.keyboard.press("Escape");
  await page.press(".timeline-slider", "ArrowRight");
  await page.click("#timer");
  await toggle(1, "Disable slide");
  assert.equal(await page.inputValue("#page-jump"), "3");
  assert.equal(await page.textContent("#timer"), "Pause");
  assert.notEqual(await page.textContent("#elapsed"), "00:00");
  assert.equal(await page.textContent(".timeline-labels span:last-child"), "25:00");

  await thumb(2).press("Shift+F10");
  assert.equal(await menuItem.textContent(), "Enable slide");
  await menuItem.press("Enter");
  assert.equal(await page.inputValue("#page-jump"), "3");
  await page.keyboard.press("Home");
  assert.equal(await page.inputValue("#page-jump"), "2");
  const segment = page.getByRole("button", { name: "Slide 4", exact: true });
  await segment.hover();
  await page.waitForSelector(".timeline-preview canvas");
  assert.equal(await page.textContent(".timeline-preview span"), "4 / 6");
  await segment.click();
  assert.equal(await page.inputValue("#page-jump"), "4");
  await page.keyboard.press("End");
  await toggle(6, "Disable slide");
  assert.equal(await page.inputValue("#page-jump"), "5");
  assert.equal(await page.isVisible("#last-slide"), true);

  for (const number of [2, 3, 4]) await toggle(number, "Disable slide");
  await thumb(5).click({ button: "right" });
  assert.equal(await menuItem.isDisabled(), true);
  assert.equal(await page.textContent("#budget"), "25:00");
  await page.keyboard.press("Escape");
  await page.click("#eject");
  await page.click("#demo");
  await page.waitForSelector("#slide-list canvas");
  assert.equal(await segments.count(), 1);
  assert.equal(await page.inputValue("#page-jump"), "5");
  assert.deepEqual(errors, []);
});

test("stage, sidebar and timeline edit the selected PDF page and restore its LaTeX values", async t => {
  const { page, plan, errors } = await openDemo(t);
  await page.locator(".stage-well").click({ button: "right" });
  await page.click("#slide-time");
  await page.fill("#quick-time input", "40");
  await page.press("#quick-time input", "Enter");
  assert.equal(await page.textContent("#budget"), "00:40");
  await page.locator(".timeline-pages [data-slide='3']").click({ button: "right" });
  await page.click("#slide-note");
  await page.fill("#quick-note textarea", "Discuss the result");
  await page.keyboard.press("Escape");
  assert.equal(await page.inputValue("#page-jump"), "1");
  await page.locator("#slide-list [data-slide='3']").click({ button: "right" });
  await page.click("#slide-toggle");
  await page.waitForFunction(() => window.savedPlan?.pages[2].disabled === true);
  assert.equal(await page.evaluate(() => window.savedPlan.pages[2].notes), "Discuss the result");

  await page.click("#plan");
  const row = page.locator("#plan-rows tr").first();
  await row.getByRole("button", { name: "10", exact: true }).click();
  assert.equal(await row.locator("input[type=text]").inputValue(), "10");
  const third = page.locator("#plan-rows tr").nth(2);
  assert.equal(await third.locator("textarea").inputValue(), "Discuss the result");
  await third.locator("summary").click();
  await third.getByRole("button", { name: "Restore original note" }).click();
  assert.equal(await third.locator("textarea").inputValue(), plan[2].notes);
  await page.click("#restore-latex");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".timeline-pages button").count(), 6);
  assert.deepEqual(errors, []);
});
