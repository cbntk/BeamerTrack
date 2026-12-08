import type { Plan } from "./bridge";
import { formatTime } from "./clock";
import { bindDuration } from "./duration-input";
import { el } from "./layout";
import { tr } from "./i18n";

function editableDuration(seconds: number) {
  return Number.isInteger(seconds) && seconds >= 60 ? formatTime(seconds) : String(seconds);
}

interface EditorActions {
  total(): number;
  time(page: number, value: number): void;
  note(page: number, value: string | null): void;
  toggle(page: number): void;
  setTotal(value: number): void;
  setSplit(value: boolean): void;
  restore(): void;
  importEdits(): void;
}

export function openPlanEditor(plan: Plan, split: boolean, actions: EditorActions) {
  const dialog = el<HTMLDialogElement>("plan-dialog");
  if (dialog.open) return;
  const form = el<HTMLFormElement>("plan-form");
  const total = el<HTMLInputElement>("total");
  const splitInput = el<HTMLInputElement>("split");
  const rows = el<HTMLTableSectionElement>("plan-rows");
  const error = el("plan-error");
  const restore = el<HTMLButtonElement>("restore-latex");
  const migrate = el<HTMLButtonElement>("import-edits");
  el("plan-source").textContent = plan.source.split(" · ").map(part => tr(part)).join(" · ");
  splitInput.checked = split;
  error.textContent = "";
  const fields = plan.pages.map((slide, i) => {
    const number = i + 1;
    const row = rows.insertRow();
    row.insertCell().textContent = String(number);
    const input = document.createElement("input");
    input.type = "text";
    input.setAttribute("aria-label", tr("Weight for slide {page}", { page: number }));
    row.insertCell().append(input);
    const budget = row.insertCell();
    const original = row.insertCell();
    const base = plan.latexPages?.[i];
    if (base) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = editableDuration(base.seconds);
      button.title = tr("Restore original weight");
      button.onclick = () => { actions.time(number, base.seconds); refresh(); };
      original.append(button);
    } else original.textContent = "–";
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.setAttribute("aria-label", tr("Enable slide {page}", { page: number }));
    row.insertCell().append(enabled);
    const note = document.createElement("textarea");
    note.setAttribute("aria-label", tr("Notes for slide {page}", { page: number }));
    const noteCell = row.insertCell();
    noteCell.append(note);
    if (base) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = tr("Original note");
      const text = document.createElement("p");
      text.textContent = base.notes ?? "–";
      const useOriginal = document.createElement("button");
      useOriginal.type = "button";
      useOriginal.textContent = tr("Restore original note");
      useOriginal.onclick = () => { actions.note(number, base.notes); refresh(); };
      details.append(summary, text, useOriginal);
      noteCell.append(details);
    }
    editDuration(input, value => actions.time(number, value));
    enabled.onchange = () => { actions.toggle(number); refresh(); };
    note.oninput = () => actions.note(number, note.value);
    return { input, enabled, note, budget };
  });

  function editDuration(input: HTMLInputElement, commit: (value: number) => void) {
    const flush = bindDuration(input, value => { commit(value); refresh(input); }, bad => {
      error.textContent = bad ? tr("Enter valid durations greater than zero.") : "";
    });
    input.onblur = () => {
      flush();
      input.removeAttribute("aria-invalid");
      error.textContent = "";
      refresh();
    };
  }
  function refresh(editing?: HTMLInputElement) {
    const sum = plan.pages.reduce((s, p) => s + (p.disabled ? 0 : p.seconds), 0);
    const count = plan.pages.filter(p => !p.disabled).length;
    if (editing !== total) total.value = editableDuration(actions.total());
    fields.forEach(({ input, enabled, note, budget }, i) => {
      const slide = plan.pages[i];
      if (editing !== input) input.value = editableDuration(slide.seconds);
      enabled.checked = !slide.disabled;
      enabled.disabled = enabled.checked && count === 1;
      budget.textContent = slide.disabled ? "–" : formatTime(Math.round(slide.seconds / sum * actions.total()));
      if (note.value !== (slide.notes ?? "")) note.value = slide.notes ?? "";
    });
    migrate.hidden = !plan.legacyPlan;
  }
  editDuration(total, actions.setTotal);
  splitInput.onchange = () => actions.setSplit(splitInput.checked);
  restore.hidden = !plan.latexPages;
  restore.onclick = () => { actions.restore(); refresh(); };
  migrate.onclick = () => { actions.importEdits(); refresh(); };
  form.onsubmit = e => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); };
  dialog.addEventListener("close", () => { rows.replaceChildren(); }, { once: true });
  refresh();
  dialog.showModal();
}
