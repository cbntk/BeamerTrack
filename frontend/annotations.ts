import { SlideInk } from "./ink";
import { InkOverlay } from "./ink-overlay";
import { publishInk } from "./ink-link";
import { onLanguageChange, tr } from "./i18n";
import "./annotations.css";

const paths = {
  pen: '<path d="m3 16 11-11 5 5L8 21l-6 1z"/><path d="m12 7 5 5m-14 4 5 5"/><path d="m14 5 2-2a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3l-2 2z" fill="var(--ink-color)"/>',
  eraser: '<path d="m4 12 9-9a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-9 10H9l-5-5a3 3 0 0 1 0-4zM8 8l8 8m-5 5h10"/>',
  laser: '<path d="m3 18 9-9 4 4-9 9z" fill="var(--ink-color)"/><path d="m15 6 3-3m0 5 4-1m-6-4 1-2m-5 8 4 4"/>',
  palette: '<path d="M21 11a9 9 0 1 0-9 10c2 0 2-2 1-3s-1-3 2-3h2c3 0 4-1 4-4z"/><circle cx="7" cy="10" r="1"/><circle cx="10" cy="6.8" r="1"/><circle cx="15" cy="7" r="1"/><circle cx="18" cy="11" r="1"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};
type Tool = "pen" | "eraser" | "laser";
const svg = (name: keyof typeof paths) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';

function labelled(node: HTMLElement, title: string) {
  function translate() {
    node.title = tr(title);
    node.setAttribute("aria-label", tr(title));
  }
  onLanguageChange(translate);
  translate();
}

export function createAnnotations(report: (error: unknown) => void) {
  const toolbar = document.querySelector<HTMLElement>("#annotation-tools")!;
  const expand = document.querySelector<HTMLButtonElement>("#expand-stage")!;
  const workspace = document.querySelector<HTMLElement>("#workspace")!;
  const overlay = new InkOverlay(document.querySelector<HTMLElement>("#current-pdf")!);
  const ink = new SlideInk();
  let selected = { id: null as string | null, page: 1, split: false };
  let tool: Tool | null = null, color = "#ff3b30", width = 3;
  let pointer: number | null = null;
  let expanded = false;

  function refresh() {
    overlay.show(ink, selected.split, !!selected.id);
    publish();
  }
  function finish() {
    if (pointer !== null && overlay.element.hasPointerCapture(pointer)) overlay.element.releasePointerCapture(pointer);
    pointer = null;
    ink.finish();
  }
  function restore(action: "undo" | "redo") {
    if (!selected.id) return;
    finish();
    if (ink.restore(action)) refresh();
  }
  const publish = publishInk(() => selected, () => ink, restore, report);

  function button(id: string, label: string, image: keyof typeof paths) {
    const control = document.createElement("button");
    control.type = "button";
    control.id = id;
    control.className = "ink-button";
    labelled(control, label);
    control.innerHTML = svg(image);
    return control;
  }
  toolbar.setAttribute("role", "group");
  labelled(toolbar, "Drawing tools");
  const controls = new Map<Tool, HTMLButtonElement>();
  for (const [name, title] of [["pen", "Pen"], ["eraser", "Eraser"], ["laser", "Laser pointer"]] as const) {
    const control = button("ink-" + name, title, name);
    controls.set(name, control);
    control.setAttribute("aria-pressed", "false");
    control.onclick = () => {
      finish();
      tool = tool === name ? null : name;
      for (const [value, element] of controls) element.setAttribute("aria-pressed", String(value === tool));
      overlay.element.classList.toggle("ink-active", !!tool);
      ink.laser = null;
      refresh();
    };
    toolbar.append(control);
  }

  const palette = document.createElement("label");
  palette.className = "ink-palette ink-button";
  labelled(palette, "Choose pen color");
  palette.innerHTML = svg("palette");
  const picker = document.createElement("input");
  picker.type = "color";
  picker.id = "ink-color";
  picker.value = color;
  labelled(picker, "Choose pen color");
  picker.oninput = () => {
    color = picker.value;
    toolbar.style.setProperty("--ink-color", color);
    if (ink.laser) ink.laser = { ...ink.laser, color };
    refresh();
  };
  palette.append(picker);
  const size = document.createElement("input");
  size.type = "number";
  size.id = "ink-width";
  size.min = "1";
  size.max = "20";
  size.step = "1";
  size.value = String(width);
  labelled(size, "Pen thickness / laser size");
  function setWidth(n: number) {
    if (!Number.isFinite(n)) n = width;
    width = Math.min(20, Math.max(1, Math.round(n)));
    size.value = String(width);
    if (ink.laser) ink.laser = { ...ink.laser, width: width * (selected.split ? .5 : 1) };
    refresh();
  }
  size.onfocus = () => size.select();
  size.oninput = () => {
    const n = size.valueAsNumber;
    if (Number.isInteger(n) && n >= 1 && n <= 20) setWidth(n);
  };
  size.onchange = () => setWidth(size.valueAsNumber);
  size.onblur = () => setWidth(size.valueAsNumber);
  const arrows = document.createElement("span");
  arrows.className = "ink-size-arrows";
  for (const [image, title, increment] of [["up","Increase value",1],["down","Decrease value",-1]] as const) {
    const control = button("ink-width-" + image, title, image);
    control.onclick = () => setWidth(width + increment);
    arrows.append(control);
  }
  toolbar.append(palette, size, arrows);

  function toggleExpanded() {
    expanded = !expanded;
    workspace.classList.toggle("slide-expanded", expanded);
    expand.setAttribute("aria-pressed", String(expanded));
  }
  expand.setAttribute("aria-pressed", "false");
  expand.onclick = toggleExpanded;

  function apply(event: PointerEvent) {
    if (!selected.id || !tool) return;
    const point = overlay.point(event);
    const relativeWidth = width * (selected.split ? .5 : 1);
    if (tool === "laser") {
      ink.laser = point ? { point, width: relativeWidth, color } : null;
    } else if (point && event.pointerId === pointer) {
      if (tool === "pen") ink.pen(point, color, relativeWidth);
      if (tool === "eraser") {
        const rect = overlay.element.getBoundingClientRect();
        ink.erase(point, rect.width * (selected.split ? 2 : 1), rect.height);
      }
    } else return;
    refresh();
  }
  overlay.element.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || !tool) return;
    event.preventDefault();
    // Buttons keep focus after activation. Release text-editor focus so
    // drawing shortcuts apply to the slide when the user draws on it.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    finish();
    pointer = event.pointerId;
    overlay.element.setPointerCapture(pointer);
    apply(event);
  };
  overlay.element.onpointermove = event => {
    if (!event.isPrimary) return;
    const samples = event.getCoalescedEvents?.();
    if (samples?.length && tool === "pen" && pointer !== null) {
      for (const sample of samples) apply(sample);
    } else apply(event);
  };
  overlay.element.onpointerup = event => {
    if (event.pointerId !== pointer) return;
    apply(event);
    finish();
    if (event.pointerType !== "mouse" && ink.laser) { ink.laser = null; refresh(); }
  };
  function clearPointer() {
    finish();
    if (ink.laser) { ink.laser = null; refresh(); }
  }
  overlay.element.onpointercancel = clearPointer;
  overlay.element.onlostpointercapture = () => {
    if (pointer !== null) clearPointer();
  };
  overlay.element.onpointerleave = () => { if (ink.laser) { ink.laser = null; refresh(); } };
  window.addEventListener("blur", clearPointer);

  window.addEventListener("keydown", event => {
    const editing = event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]");
    if (editing || document.querySelector("dialog[open]") || !(event.ctrlKey || event.metaKey) || event.altKey || !selected.id) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    restore(key === "y" || event.shiftKey ? "redo" : "undo");
  });

  return {
    show(id: string | null, page: number, split: boolean) {
      if (selected.id === id && selected.page === page && selected.split === split) return;
      finish();
      selected = { id, page, split };
      ink.select(id, page);
      if (!id && expanded) toggleExpanded();
      overlay.show(ink, split, !!id);
      publish(true);
    },
    collapse() {
      if (!expanded) return false;
      toggleExpanded();
      return true;
    },
  };
}
