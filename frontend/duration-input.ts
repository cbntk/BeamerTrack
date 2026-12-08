import { parseDuration } from "./clock";

// Wait for a complete number before rescaling a running clock. Blur and Enter
// commit immediately, including when a presenter closes the surrounding dialog.
export function bindDuration(input: HTMLInputElement, commit: (value: number) => void, invalid: (invalid: boolean) => void) {
  let timer: ReturnType<typeof setTimeout>;
  let dirty = false;
  function flush() {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    const value = parseDuration(input.value);
    if (value !== undefined) commit(value);
  }
  input.oninput = () => {
    clearTimeout(timer);
    dirty = true;
    const bad = parseDuration(input.value) === undefined;
    input.setAttribute("aria-invalid", String(bad));
    invalid(bad);
    if (!bad) timer = setTimeout(flush, 350);
  };
  input.onchange = flush;
  input.onkeydown = event => {
    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
  };
  return flush;
}
