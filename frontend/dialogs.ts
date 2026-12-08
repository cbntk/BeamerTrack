import type { Plan } from "./bridge";
import { formatTime, parseDuration } from "./clock";
import { el } from "./layout";
import { tr } from "./i18n";

function editableDuration(seconds: number) {
  return Number.isInteger(seconds) && seconds >= 60 ? formatTime(seconds) : String(seconds);
}

interface PlanChanges {
  weights: number[];
  notes: (string | null)[];
  totalSeconds: number | null;
  split: boolean;
}

export function openPlanEditor(
  plan: Plan, duration: number, split: boolean, disabledPages: ReadonlySet<number>,
  apply: (changes: PlanChanges) => Promise<void>, report: (error: unknown) => void,
) {
  const dialog = el<HTMLDialogElement>("plan-dialog");
  if (dialog.open) return;
  const form = el<HTMLFormElement>("plan-form");
  const total = el<HTMLInputElement>("total");
  const splitInput = el<HTMLInputElement>("split");
  const rows = el<HTMLTableSectionElement>("plan-rows");
  el("plan-source").textContent = plan.source.split(" · ").map(part => tr(part)).join(" · ");
  total.value = editableDuration(duration);
  let automaticValue = total.value;
  let hasCustomTotal = plan.totalSeconds !== null;
  const draftNotes = plan.pages.map(slide => slide.notes);
  splitInput.checked = split;
  el("plan-error").textContent = "";

  rows.replaceChildren(...plan.pages.map((slide, i) => {
    const row = document.createElement("tr");
    row.insertCell().textContent = String(i + 1);
    const input = document.createElement("input");
    input.type = "text";
    input.setAttribute("aria-label", tr("Weight for slide {page}", { page: i + 1 }));
    input.value = editableDuration(slide.seconds);
    row.insertCell().append(input);
    row.insertCell();
    const note = document.createElement("textarea");
    note.value = slide.notes ?? "";
    note.setAttribute("aria-label", tr("Notes for slide {page}", { page: i + 1 }));
    note.oninput = () => { draftNotes[i] = note.value; };
    row.insertCell().append(note);
    return row;
  }));

  function draft() {
    const weights = Array.from(rows.querySelectorAll("input"), input => parseDuration(input.value) ?? 0);
    const sum = weights.reduce((a, b) => a + b, 0);
    // Without a custom total, imported slide weights determine the runtime.
    const automatic = !hasCustomTotal && total.value === automaticValue;
    const seconds = automatic ? sum : parseDuration(total.value) ?? 0;
    return { weights, sum, automatic, seconds };
  }

  function preview() {
    const { weights, sum, automatic, seconds } = draft();
    const enabledSum = weights.reduce((sum, weight, i) => sum + (disabledPages.has(i + 1) ? 0 : weight), 0);
    Array.from(rows.rows).forEach((row, i) => {
      row.cells[2].textContent = enabledSum && seconds && weights[i] && !disabledPages.has(i + 1)
        ? formatTime(Math.round(weights[i] / enabledSum * seconds)) : "–";
    });
    if (automatic && sum > 0) {
      automaticValue = editableDuration(sum);
      total.value = automaticValue;
    }
  }

  const restore = el<HTMLButtonElement>("restore-latex");
  restore.hidden = !plan.latexPages;
  restore.onclick = () => {
    if (!plan.latexPages) return;
    plan.latexPages.forEach((slide, i) => {
      rows.rows[i].querySelector("input")!.value = editableDuration(slide.seconds);
      rows.rows[i].querySelector("textarea")!.value = slide.notes ?? "";
      draftNotes[i] = slide.notes;
    });
    hasCustomTotal = false;
    automaticValue = total.value;
    preview();
  };
  form.oninput = preview;
  form.onsubmit = event => {
    event.preventDefault();
    const { weights, sum, automatic, seconds } = draft();
    if (!seconds || !Number.isFinite(sum) || weights.includes(0)) {
      el("plan-error").textContent = tr("Enter valid durations greater than zero.");
      return;
    }
    void apply({ weights, notes: draftNotes, totalSeconds: automatic ? null : seconds, split: splitInput.checked })
      .then(() => dialog.close()).catch(report);
  };
  dialog.addEventListener("close", () => {
    restore.onclick = null;
    form.oninput = form.onsubmit = null;
    rows.replaceChildren();
  }, { once: true });
  preview();
  dialog.showModal();
}
