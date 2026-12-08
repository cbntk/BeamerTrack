import type { Plan } from "./bridge";
import { parseDuration } from "./clock";
import { onLanguageChange, tr } from "./i18n";
import { bindDuration } from "./duration-input";
import { el } from "./layout";

export function createSlideMenu(getPlan: () => Plan | undefined, toggle: (page: number) => void,
  changeTime: (page: number, seconds: number) => void, changeNote: (page: number, note: string) => void) {
  const menu = el("slide-menu");
  const toggleButton = el<HTMLButtonElement>("slide-toggle");
  const dialog = el<HTMLDialogElement>("slide-edit");
  const time = el("quick-time").querySelector("input")!;
  const note = el("quick-note").querySelector("textarea")!;
  let target: HTMLElement | null = null;
  let page = 0;

  function close(focus = false) {
    menu.hidden = true;
    if (focus) target?.focus({ preventScroll: true });
    target = null;
  }

  function open(element: HTMLElement, x: number, y: number) {
    const plan = getPlan();
    page = Number(element.dataset.slide);
    const slide = plan?.pages[page - 1];
    if (!plan || !slide) return;
    target = element;
    toggleButton.textContent = tr(slide.disabled ? "Enable slide" : "Disable slide");
    toggleButton.disabled = !slide.disabled && !plan.pages.some((s, i) => !s.disabled && i !== page - 1);
    menu.hidden = false;
    menu.style.left = Math.max(0, Math.min(x, innerWidth - menu.offsetWidth)) + "px";
    menu.style.top = Math.max(0, Math.min(y, innerHeight - menu.offsetHeight)) + "px";
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")!.focus({ preventScroll: true });
  }

  function editor(kind: "time" | "note") {
    const slide = getPlan()?.pages[page - 1];
    if (!slide) return;
    close(true);
    el("quick-error").textContent = "";
    el("quick-time").hidden = kind !== "time";
    el("quick-note").hidden = kind !== "note";
    el("slide-edit-title").textContent = tr(kind === "time" ? "Change time for slide {page}" : "Edit note for slide {page}", { page });
    time.value = String(slide.seconds);
    note.value = slide.notes ?? "";
    dialog.showModal();
    const field = kind === "time" ? time : note;
    field.focus();
    field.select();
  }

  toggleButton.onclick = () => { close(true); toggle(page); };
  el("slide-time").onclick = () => editor("time");
  el("slide-note").onclick = () => editor("note");
  const flushTime = bindDuration(time, value => changeTime(page, value), bad => {
    el("quick-error").textContent = bad ? tr("Enter valid durations greater than zero.") : "";
  });
  time.onblur = flushTime;
  time.onkeydown = e => { if (e.key === "Enter" && parseDuration(time.value) !== undefined) { flushTime(); dialog.close(); } };
  note.oninput = () => changeNote(page, note.value);
  document.addEventListener("contextmenu", e => {
    const item = e.target instanceof Element && e.target.closest<HTMLElement>("[data-slide]");
    if (item) { e.preventDefault(); open(item, e.clientX, e.clientY); }
  });
  document.addEventListener("keydown", e => {
    const item = e.target instanceof Element && e.target.closest<HTMLElement>("[data-slide]");
    if (item && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      const rect = item.getBoundingClientRect();
      open(item, rect.left, rect.bottom);
    }
  });
  menu.onkeydown = e => {
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    }
    e.stopPropagation();
  };
  for (const event of ["pointerdown", "focusin", "wheel"]) {
    document.addEventListener(event, e => { if (e.target instanceof Node && !menu.contains(e.target)) close(); });
  }
  window.addEventListener("resize", () => close());
  window.addEventListener("blur", () => close());
  onLanguageChange(() => close());
  return { close() { close(); dialog.close(); } };
}
