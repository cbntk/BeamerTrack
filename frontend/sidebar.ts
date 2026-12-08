import { onLanguageChange, tr } from "./i18n";
import { el, icon } from "./layout";
import { PageSurface, type Pdf } from "./pdf";

const minimumWidth = 140;
const maximumWidth = 528;
const defaultWidth = 238;
const widthKey = "beamertrack.sidebar.width";
const expandedKey = "beamertrack.sidebar.expanded";

export function createSlideSidebar(
  selectPage: (page: number) => void, toggleSlide: (page: number) => void,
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

  const menu = el("slide-menu");
  const action = menu.querySelector("button")!;
  let menuPage = 0;

  function closeMenu(restoreFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (restoreFocus) (list.children[menuPage - 1] as HTMLElement)?.focus({ preventScroll: true });
    menuPage = 0;
  }

  function openMenu(page: number, x: number, y: number) {
    menuPage = page;
    const disabled = disabledPages.has(page);
    action.textContent = tr(disabled ? "Enable slide" : "Disable slide");
    action.disabled = !disabled && disabledPages.size + 1 >= list.children.length;
    menu.hidden = false;
    menu.style.left = Math.max(0, Math.min(x, innerWidth - menu.offsetWidth)) + "px";
    menu.style.top = Math.max(0, Math.min(y, innerHeight - menu.offsetHeight)) + "px";
    (action.disabled ? menu : action).focus({ preventScroll: true });
  }
  action.onclick = () => {
    const number = menuPage;
    closeMenu(true);
    toggleSlide(number);
    list.children[number - 1]?.setAttribute("aria-disabled", String(disabledPages.has(number)));
  };
  menu.onkeydown = event => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      closeMenu(true);
    }
    event.stopPropagation();
  };
  document.addEventListener("pointerdown", event => {
    if (event.target instanceof Node && !menu.contains(event.target)) closeMenu();
  });
  document.addEventListener("focusin", event => {
    if (event.target instanceof Node && !menu.contains(event.target)) closeMenu();
  });
  window.addEventListener("blur", () => closeMenu());
  window.addEventListener("resize", () => closeMenu());
  list.addEventListener("wheel", () => closeMenu(), { passive: true });
  onLanguageChange(() => closeMenu());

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
    closeMenu();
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
      button.oncontextmenu = event => {
        event.preventDefault();
        openMenu(number, event.clientX, event.clientY);
      };
      button.onkeydown = event => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        const rect = button.getBoundingClientRect();
        openMenu(number, rect.left, rect.bottom);
      };
      observer!.observe(host);
      return button;
    });
    list.replaceChildren(...buttons);
    el("slide-total").textContent = String(pdf.numPages);
  }

  return {
    toggle,
    clear,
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
