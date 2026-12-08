export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// The interface uses a small family of hand-drawn, 24-unit line icons.
const paths = {
  eject: '<path d="m3.5 14 8.5-10 8.5 10Z"/><rect x="3.5" y="17" width="17" height="3" rx=".8"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  expand: '<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  gear: '<path d="m9 3-.8 2.4-2.1 1-2.3-.3-1.6 2.8 1.5 1.9v2.4l-1.5 1.9 1.6 2.8 2.3-.3 2.1 1L9 21h5l.8-2.4 2.1-1 2.3.3 1.6-2.8-1.5-1.9v-2.4l1.5-1.9-1.6-2.8-2.3.3-2.1-1L14 3Z"/><circle cx="11.5" cy="12" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.5 14.5a8.8 8.8 0 0 1-11-11 9 9 0 1 0 11 11Z"/>',
  system: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8M6 7h3"/>',
  file: '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v6h5"/>',
  folder: '<path d="M3 8V5.8C3 4.8 3.8 4 4.8 4h5l2 2H19c1.1 0 2 .9 2 2v1"/><path d="M3 9h18.5l-2 10H4.4z"/>',
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  slides: '<rect x="3" y="7" width="15" height="13" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v10"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  notes: '<path d="M5 3h12l3 3v15H5zM8 9h9M8 13h9M8 17h5"/>',
  stopwatch: '<circle cx="12" cy="14" r="7.5"/><path d="M12 14l3-3M9 2h6m-3 0v4m7 1 1.5-1.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  settings: '<path d="M3 6h7m4 0h7M3 18h11m4 0h3M3 12h1m4 0h13"/><circle cx="12" cy="6" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  blackout: '<rect x="3" y="4" width="18" height="15" rx="2"/><path d="m3 20 18-17"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.3A2.5 2.5 0 0 1 12 7c1.5 0 2.6.9 2.6 2.4 0 1.2-.7 1.8-1.6 2.5-.8.6-1 .9-1 2M12 17h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
export type Icon = keyof typeof paths;
export const icon = (name: Icon) => `<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const iconButton = (id: string, name: Icon, label: string) => `<button id="${id}" class="icon-button" data-slot="button" data-size="icon" aria-label="${label}" title="${label}">${icon(name)}</button>`;
const closeButton = () => `<button class="icon-button close-dialog" data-slot="button" data-size="icon" aria-label="Close" title="Close">${icon("close")}</button>`;
const shortcuts = [
  ["→ / Page Down", "Next slide"], ["← / Page Up", "Previous slide"], ["Home / End", "First / last slide"],
  ["P", "Start or pause the timer"], ["V", "Play or pause video"],
  ["Space", "Play or pause the active video, otherwise start or pause the clock"], ["F5", "Open or close the audience window"],
  ["F11", "Fullscreen in the audience window"], ["B / .", "Toggle black screen"], ["G", "Slide overview"],
  ["Ctrl / ⌘ + O", "Open PDF"], ["Ctrl / ⌘ + S", "Save schedule and notes"], ["Ctrl / ⌘ + R", "Reset timer"],
  ["T", "Show or hide the time monitor"], ["Ctrl / ⌘ + Z", "Undo drawing"],
  ["Ctrl / ⌘ + Shift + Z", "Redo drawing"], ["Esc", "Close dialog, black screen or output"], ["F1", "Open help"],
];
export const layout = `
<header class="topbar">
  <div class="brand"><img src="/beamertrack.svg" alt="" width="31" height="31"><strong>BeamerTrack</strong></div>
  <span class="division"></span><span id="file-name" class="file-name">No PDF open</span>
  <button id="eject" class="icon-button" disabled aria-label="Eject PDF" title="Eject PDF">${icon("eject")}</button>
  <div class="grow"></div>
  <div class="top-actions">
    <label class="target-duration"><span>Total duration</span><span class="duration-input"><input id="header-total" type="number" step="any" min="0.1" max="1440" value="20" aria-label="Total duration in minutes" disabled><small>min</small></span></label>
    <button id="plan" title="Schedule" aria-label="Schedule" disabled>${icon("clock")}<span>Schedule</span></button>
    <div class="toolbar-menu open-group"><button data-open title="Open PDF" aria-label="Open PDF">${icon("folder")}<span>Open PDF</span></button><button id="recent" aria-label="Recently opened PDFs" title="Recently opened PDFs" aria-expanded="false" aria-controls="recent-menu">${icon("chevron")}</button><div id="recent-menu" class="toolbar-popover" hidden></div></div>
    <span id="language-control"></span>
    ${iconButton("theme-control", "system", "Switch color scheme")}
    <div class="toolbar-menu">${iconButton("settings", "gear", "Settings and shortcuts")}<div id="settings-menu" class="toolbar-popover" hidden></div></div>
    <button class="primary" id="audience" title="Present (F5)" disabled>${icon("screen")}<span>Present</span></button>
  </div>
</header>
<section id="empty" class="empty" data-slot="empty">
  <div class="empty-inner">
    <div class="paper-stack" data-slot="empty-icon" aria-hidden="true">
      <div class="paper-back"></div>
      <div class="paper-front"><div class="paper-graph"><i></i><i></i><i></i><i></i><i></i></div><div class="paper-line"></div><div class="paper-line short"></div><div class="paper-rule"></div></div>
      <div class="paper-pin">${icon("play")}</div>
    </div>
    <div data-slot="empty-header"><h1 data-slot="empty-title">Open presentation</h1>
    <p data-slot="empty-description">Drop a PDF here or choose a file.</p></div>
    <div class="empty-actions" data-slot="empty-content"><button class="primary" data-open>${icon("folder")}Open PDF</button><button id="demo">${icon("slides")}Open example</button></div>
  </div>
</section>
<section id="workspace" class="workspace" hidden>
  <aside class="panel slides-sidebar" id="slides-sidebar" aria-labelledby="slides-heading">
    <div class="panel-heading"><h2 id="slides-heading">${icon("slides")}Slides</h2><span id="slide-total" class="counter"></span></div>
    <nav id="slide-list" aria-label="Slide overview"></nav>
  </aside>
  <div id="sidebar-resizer" role="separator" aria-controls="slides-sidebar" aria-label="Slide sidebar width" aria-orientation="vertical" tabindex="0"></div>
  <div class="workspace-main">
  <div class="workgrid">
    <section data-slot="card" class="panel stage"><div class="panel-heading" data-slot="card-header">
      <button id="overview" class="icon-button" aria-controls="slides-sidebar" aria-expanded="true" aria-label="Show / hide slide sidebar · G" title="Show / hide slide sidebar · G">${icon("prev")}</button>
      <h2>Current slide</h2><div id="annotation-tools"></div><span id="current-number" class="counter"></span>${iconButton("expand-stage","expand","Expand / collapse slide view")}
    </div>
      <div class="stage-well" tabindex="0" aria-haspopup="menu"><div id="current-pdf" class="canvas-host"></div></div>
      <div class="stage-controls"><span id="deck-title" class="stage-title"></span><div class="grow"></div>
        ${iconButton("previous","prev","Previous slide (←)")}<input id="page-jump" type="number" min="1" value="1" aria-label="Go directly to a PDF page" title="Go directly to a PDF page"><span id="page-count" class="nav-count"></span>${iconButton("next","next","Next slide (→)")}
      </div>
    </section>
    <div class="side">
      <section data-slot="card" class="panel preview"><div class="panel-heading" data-slot="card-header"><h2>${icon("slides")}Next slide</h2><span id="next-number" class="counter"></span></div><div class="preview-content"><div id="next-pdf" class="canvas-host"></div><span id="last-slide" hidden>End of presentation</span></div></section>
      <section data-slot="card" class="panel notes"><div class="panel-heading" data-slot="card-header"><h2>${icon("notes")}Speaker notes</h2><span class="private">${icon("lock")}Private</span></div>
        <div id="right-notes" class="canvas-host" hidden></div>
        <textarea id="notes" aria-label="Private speaker notes for the current slide" placeholder="Notes for this slide …"></textarea>
        <div id="save-status" class="save-status"></div>
      </section>
    </div>
  </div>
  <section data-slot="card" class="panel timing">
    <div class="panel-heading" data-slot="card-header">
      <h2>${icon("stopwatch")}Timing</h2><span id="pace" class="pace">Ready</span>
      <span class="wall" title="Clock">${icon("clock")}<time id="wall" aria-label="Clock"></time></span>
      <div class="grow"></div>
      <button id="monitor" class="quiet" title="Time monitor (T)">${icon("screen")}<span>Time monitor</span></button>
      <div class="timer-actions"><button class="primary" id="timer">${icon("play")}Start</button>${iconButton("reset","reset","Reset timer (Ctrl+R)")}</div>
    </div>
    <div class="timing-body"><div class="readouts">
      <div><small>Slide</small><strong id="slide-position">–</strong></div>
      <div><small>Elapsed</small><strong id="elapsed">00:00</strong></div>
      <div><small>Remaining</small><strong id="remaining">00:00</strong></div>
      <div><small>Slide budget</small><strong id="budget">00:00</strong></div>
      <div><small>Deviation</small><strong id="deviation">00:00</strong></div>
      <div><small>Expected finish</small><strong id="end-time">–</strong></div>
    </div></div>
    <div id="timeline"></div>
  </section>
  </div>
</section>
<div id="slide-menu" class="toolbar-popover" role="menu" aria-label="Slide actions" tabindex="-1" hidden>
  <button id="slide-toggle" type="button" role="menuitem"></button>
  <button id="slide-time" type="button" role="menuitem">Change time</button>
  <button id="slide-note" type="button" role="menuitem">Edit note</button>
</div>
<dialog id="slide-edit" aria-labelledby="slide-edit-title"><div class="dialog-heading"><h2 id="slide-edit-title"></h2>${closeButton()}</div>
 <div class="pref-content"><label class="field" id="quick-time">Weight (seconds or MM:SS)<input type="text"></label>
 <label class="field" id="quick-note">Notes<textarea rows="5"></textarea></label>
 <small id="quick-save-status" class="save-status"></small><small id="quick-error" role="status"></small></div></dialog>
<div id="message" class="message" role="status" hidden><span></span>${iconButton("dismiss","close","Dismiss message")}</div>
<dialog id="plan-dialog" aria-labelledby="plan-title" aria-describedby="plan-description"><div class="dialog-heading" data-slot="dialog-header"><div><h2 id="plan-title">Schedule</h2><small id="plan-source"></small></div>${closeButton()}</div>
 <form id="plan-form"><div class="plan-settings" data-slot="field-group"><label class="field" data-slot="field">Total duration <input id="total" type="text" required placeholder="MM:SS"></label>
 <label class="check"><input id="split" type="checkbox"> Beamer notes on the right half of each page</label></div>
 <p class="form-hint" id="plan-description">The total duration is distributed in proportion to slide weights. Enter seconds or MM:SS.</p>
 <div class="table-wrap"><table><thead><tr><th>Slide</th><th>Weight</th><th>Planned time</th><th>Original weight</th><th>Enabled</th><th>Notes</th></tr></thead><tbody id="plan-rows"></tbody></table></div>
 <div class="dialog-actions" data-slot="dialog-footer"><button type="button" id="restore-latex" hidden>Reset schedule and notes to LaTeX values</button><button type="button" id="import-edits" hidden>Import previous local edits</button><small id="plan-save-status" class="save-status"></small><span id="plan-error" role="alert"></span></div></form></dialog>
<dialog id="help-dialog" aria-labelledby="help-title"><div class="dialog-heading" data-slot="dialog-header"><h2 id="help-title">Help</h2>${closeButton()}</div>
 <div class="help-content"><h3>Notes and timing from LaTeX</h3><p>The package <code>beamertrack.sty</code> belongs alongside the TeX file. Load it with <code>\\usepackage{beamertrack}</code>. After compiling, keep the <code>.btrack</code> file next to the PDF.</p>
 <p>In a frame, <code>\\btnote{My note}</code> sets the speaker note. <code>\\btplaytime{01:30}</code> gives the entire frame 90 seconds.</p>
 <dl class="latex-commands">
   <dt><code>\\btbackup</code></dt><dd>Start this frame with all its overlays disabled.</dd>
   <dt><code>\\btlinkedvideo[width=.7\\linewidth]{poster.jpg}{film.mp4}</code></dt><dd>Links to a video file next to the PDF.</dd>
   <dt><code>\\btembeddedvideo[width=.7\\linewidth]{poster.jpg}{film.mp4}</code></dt><dd>Embeds the video in the PDF at compile time.</dd>
   <dt><code>\\btanimation[autoplay,loop]{6}{…}</code></dt><dd>Displays the supplied animation frames at six frames per second.</dd>
 </dl>
 <button id="export-latex">${icon("download")}Save LaTeX package …</button>
 <h3>Timing</h3>
 <p>Click an upper segment to jump to its slide. Drag the time marker on the lower bar to adjust the timer. Hover over a segment to preview its slide. Drag the edge of the preview to resize it.</p>
 <h3>Keyboard shortcuts</h3><dl class="shortcuts">${shortcuts.map(([key, action]) => `<dt><kbd data-slot="kbd">${key}</kbd></dt><dd>${action}</dd>`).join("")}</dl></div></dialog>
`;
