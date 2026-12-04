import { AnnotationMode, AnnotationType, GlobalWorkerOptions, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
import { invoke } from "@tauri-apps/api/core";

import { tr } from "./i18n";

export type Pdf = PDFDocumentProxy;
export type Crop = "full" | "left" | "right";
GlobalWorkerOptions.workerSrc = workerUrl;

export async function loadPdf(id: string): Promise<Pdf> {
  const bytes = await invoke<ArrayBuffer>("get_pdf", { id });
  return loadPdfBytes(bytes);
}

export async function loadPdfBytes(bytes: ArrayBuffer): Promise<Pdf> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
    enableXfa: false,
  });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy();
    if (error instanceof Error && error.name === "PasswordException") {
      throw new Error("Please open an unlocked copy of this PDF.");
    }
    throw error;
  }
}

export async function annotationNotes(pdf: Pdf, pageNumber: number) {
  const page = await pdf.getPage(pageNumber);
  const annotations = await page.getAnnotations();
  return annotations
    .filter(item => item.annotationType === AnnotationType.TEXT || item.annotationType === AnnotationType.FREETEXT)
    .map(item => item.contentsObj?.str || item.contents || "")
    .filter(Boolean)
    .join("\n\n");
}

// Each target draws into a detached canvas. A superseded or half-drawn page
// (including its right-hand notes) never reaches the audience window.
export class PageSurface {
  private request = 0;
  private rendering?: RenderTask;
  private selection?: { pdf: Pdf; page: number; crop: Crop };
  private observer: ResizeObserver;

  constructor(private readonly host: HTMLElement, private readonly onError: (reason: unknown) => void) {
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(host);
  }

  show(pdf: Pdf, page: number, crop: Crop = "full") {
    this.selection = { pdf, page, crop };
    this.host.replaceChildren();
    this.draw();
  }

  clear() {
    this.request++;
    this.rendering?.cancel();
    this.selection = undefined;
    this.host.replaceChildren();
  }

  dispose() {
    this.clear();
    this.observer.disconnect();
  }

  private draw() {
    const selection = this.selection;
    const generation = ++this.request;
    this.rendering?.cancel();
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!selection || !width || !height) return;
    void (async () => {
      const page = await selection.pdf.getPage(selection.page);
      if (generation !== this.request) return;
      const base = page.getViewport({ scale: 1 });
      const portion = selection.crop === "full" ? 1 : 0.5;
      const fit = Math.min(width / (base.width * portion), height / base.height);
      const cssWidth = Math.max(1, Math.floor(base.width * portion * fit));
      const cssHeight = Math.max(1, Math.floor(base.height * fit));
      const density = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(cssWidth, cssHeight));
      const viewport = page.getViewport({ scale: fit * density });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width * portion));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.style.width = cssWidth + "px";
      canvas.style.height = cssHeight + "px";
      canvas.setAttribute("aria-label", tr("Slide {page}", { page: selection.page }));
      this.rendering = page.render({
        canvas, viewport, annotationMode: AnnotationMode.DISABLE,
        transform: selection.crop === "right" ? [1, 0, 0, 1, -viewport.width / 2, 0] : undefined,
      });
      await this.rendering.promise;
      if (generation === this.request) this.host.replaceChildren(canvas);
    })().catch(error => {
      if (generation === this.request) this.onError(error);
    });
  }
}
