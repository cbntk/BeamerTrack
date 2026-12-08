import { el, icon } from "./layout";
import { PageSurface, type Pdf } from "./pdf";

const minimumWidth = 140;
const maximumWidth = 528;
const defaultWidth = 238;
const widthKey = "beamertrack.sidebar.width";
const expandedKey = "beamertrack.sidebar.expanded";

export function createSlideSidebar(
  selectPage: (page: number) => void,
  disabledPages: ReadonlySet<number>, report: (error: unknown) => void,
) {
  const workspace = el("workspace");
  const sidebar = el("slides-sidebar");
  const list = el("slide-list");
  const handle = el("sidebar-resizer");
  const toggleButton = el<HTMLButtonElement>("overview");
  let width = defaultWidth;
  let expanded = true;
  try {
    const savedWidth = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(savedWidth) && savedWidth >= minimumWidth) width = Math.min(maximumWidth, savedWidth);
    expanded = localStorage.getItem(expandedKey) !== "false";
  } catch { /* Defaults also work with session-only storage. */ }

  let activePdf: Pdf | undefined;
  let split = false;
  let active: HTMLButtonElement | undefined;
  let observer: IntersectionObserver | undefined;
  const surfaces = new Map<HTMLElement, PageSurface>();

  function alignActive() {
    if (!expanded || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = top < list.scrollTop ? top : bottom - list.clientHeight;
    }
  }

  function applySize() {
    // At the minimum window width the stage and notes still need usable space.
    const max = Math.min(maximumWidth, Math.max(minimumWidth, workspace.clientWidth - 640));
    const visibleWidth = Math.min(width, max);
    workspace.style.setProperty("--sidebar-width", visibleWidth + "px");
    handle.setAttribute("aria-valuemin", String(minimumWidth));
    handle.setAttribute("aria-valuemax", String(max));
    handle.setAttribute("aria-valuenow", String(visibleWidth));
  }

  function applyVisibility() {
    sidebar.hidden = handle.hidden = !expanded;
    toggleButton.setAttribute("aria-expanded", String(expanded));
    toggleButton.innerHTML = icon(expanded ? "prev" : "next");
    if (expanded) requestAnimationFrame(alignActive);
  }

  function remember() {
    try {
      localStorage.setItem(widthKey, String(width));
      localStorage.setItem(expandedKey, String(expanded));
    } catch { /* The current window retains the selected state. */ }
  }

  function toggle() {
    expanded = !expanded;
    applyVisibility();
    remember();
  }

  function setWidth(value: number) {
    width = Math.max(minimumWidth, Math.min(Number(handle.getAttribute("aria-valuemax")), value));
    applySize();
  }
  let drag: { x: number; width: number } | undefined;
  handle.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    handle.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, width: sidebar.offsetWidth };
    workspace.classList.add("sidebar-resizing");
    event.preventDefault();
  };
  handle.onpointermove = event => {
    if (drag && handle.hasPointerCapture(event.pointerId)) setWidth(drag.width + event.clientX - drag.x);
  };
  handle.onlostpointercapture = () => {
    drag = undefined;
    workspace.classList.remove("sidebar-resizing");
    remember();
  };
  handle.onkeydown = event => {
    const previous = sidebar.offsetWidth;
    const step = event.shiftKey ? 40 : 10;
    const options: Record<string, number> = {
      ArrowLeft: previous - step, ArrowRight: previous + step, Home: minimumWidth, End: maximumWidth,
    };
    if (event.key in options) {
      event.preventDefault();
      event.stopPropagation();
      setWidth(options[event.key]);
      remember();
    }
  };
  toggleButton.onclick = toggle;
  new ResizeObserver(applySize).observe(workspace);
  applySize();
  applyVisibility();

  function clear() {
    observer?.disconnect();
    observer = undefined;
    surfaces.forEach(surface => surface.dispose());
    surfaces.clear();
    active = undefined;
    activePdf = undefined;
    list.replaceChildren();
    el("slide-total").textContent = "";
  }

  function rebuild(pdf: Pdf) {
    clear();
    activePdf = pdf;
    const crop = split ? "left" : "full";
    observer = new IntersectionObserver((entries, currentObserver) => {
      if (currentObserver !== observer) return;
      for (const entry of entries) {
        const host = entry.target as HTMLElement;
        if (entry.isIntersecting) {
          if (surfaces.has(host)) continue;
          const surface = new PageSurface(host, report);
          surfaces.set(host, surface);
          surface.show(pdf, Number(host.dataset.page), crop);
        } else {
          surfaces.get(host)?.dispose();
          surfaces.delete(host);
        }
      }
    }, { root: list, rootMargin: "100px 0px" });
    const buttons = Array.from({ length: pdf.numPages }, (_, index) => {
      const number = index + 1;
      const button = document.createElement("button");
      button.className = "thumbnail";
      const host = document.createElement("span");
      host.className = "thumb-canvas";
      host.dataset.page = String(number);
      host.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "thumb-label";
      label.textContent = number + " / " + pdf.numPages;
      button.append(host, label);
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-disabled", String(disabledPages.has(number)));
      button.onclick = () => { if (!disabledPages.has(number)) selectPage(number); };
      button.dataset.slide = String(number);
      observer!.observe(host);
      return button;
    });
    list.replaceChildren(...buttons);
    el("slide-total").textContent = String(pdf.numPages);
  }

  return {
    toggle,
    clear,
    refreshDisabled() {
      Array.from(list.children).forEach((button, i) => button.setAttribute("aria-disabled", String(disabledPages.has(i + 1))));
    },
    reset() {
      width = defaultWidth;
      expanded = true;
      applySize();
      applyVisibility();
      remember();
    },
    update(pdf: Pdf, page: number, notesOnRight: boolean) {
      if (activePdf !== pdf || split !== notesOnRight) {
        split = notesOnRight;
        rebuild(pdf);
      }
      const selected = list.children[page - 1] as HTMLButtonElement;
      if (selected !== active) {
        active?.removeAttribute("aria-current");
        active = selected;
        active?.setAttribute("aria-current", "page");
        alignActive();
      }
    },
  };
}
