# BeamerTrack

Present a PDF on one screen while you see the current slide, a preview, private speaker notes and a timer on the other. Give each slide a speaking budget and the timeline shows whether you are on schedule. The six-slide example includes a linked video, an embedded video and an animation.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light)" srcset="docs/screenshot-light.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshot.png">
  <img src="docs/timing-demo.webp" alt="The example talk scaled to 15 seconds. The timing bar moves steadily and turns red when the presenter advances too early or stays too long on a slide.">
</picture>

## Download

The first [GitHub Release](https://github.com/cbntk/BeamerTrack/releases) provides the versioned source as ZIP and tar.gz downloads. Use the instructions below to build a desktop installer for your platform.

## Build the app yourself

1. Install Node.js 24 with npm and Rust through rustup. Install the native build tools for your platform. On Windows choose the C++ build tools, on macOS install Xcode Command Line Tools, and on Linux install the WebKitGTK development packages listed for your distribution. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
2. Clone or download this repository and open a terminal in the folder containing `package.json`.
3. Run these two commands on the operating system you want to build for.

```sh
npm ci
npm run package
```

Open `src-tauri/target/release/bundle/` to find your installer in `nsis/` (Windows), `dmg/` (macOS), or `deb/` (Debian-based Linux). On Arch Linux, use `npm run package:arch` in step 3 to create a pacman package in `bundle/pacman/`. A local macOS build targets your Mac’s architecture. The demo is already compiled.

To run the desktop app from the source folder after `npm ci`, use `npm start`. For native Arch packages and the steps to publish a version, see the [release guide](docs/RELEASING.md).

## Give a presentation

1. Choose **Open example** to try the bundled talk, **Open PDF** to select a file, or drop your own PDF onto the window.
2. Enter the **Total duration**. In **Schedule**, edit each slide’s weight and private notes. Changing the total duration scales the slide budgets proportionally. Ordinary PDFs start with 60 seconds per page.
3. Choose **Present** (F5) to start the timer and open the audience window. With two screens, the audience sees the current slide fullscreen. With one screen, the output opens in a separate window.
4. Use the arrow keys to advance, **P** to pause the timer, **B** to black out the output, **T** to open the time monitor and **F1** for all shortcuts.

Right-click the current slide, a thumbnail or a slide segment on the timeline to enable or disable that page, change its time weight, or edit its speaker note. Disabled pages stay gray in the sidebar. Toggling them keeps the total talk duration fixed. In **Schedule**, edits save automatically. Click an original weight to restore it, or expand **Original note** to restore a single note.

The globe button opens **Languages**. Select **Deutsch** to switch the interface to German. BeamerTrack remembers your choice. The example presentation stays in English.

Click a segment of the timeline to jump to a slide, or drag the marker on the lower bar to adjust the timer. The pen, eraser and laser pointer appear on the audience screen. Click a video poster to play it. Space pauses or resumes the active video.

When a matching writable `.btrack` sits beside the PDF, BeamerTrack saves changed weights, enabled states, notes and the total duration directly in that file. Copy the PDF and its `.btrack` together to take the edited talk to another computer. Each page keeps its compiled values and an optional `app_override`. **Reset schedule and notes to LaTeX values** removes those changes. Compiling again also regenerates the file. The audience sees only the slides, while anyone receiving the `.btrack` can read its notes.

For PDFs without a schedule, the built-in example, or a read-only schedule, BeamerTrack saves changes locally. **Ctrl+S** exports a portable `.beamertrack.json`. If an older local schedule is available, **Import previous local edits** in **Schedule** lets you copy its values and notes into the `.btrack`. For PDFs with Beamer notes on the right, enable the split-page option in **Schedule**.

## Add timing, notes and media with LaTeX

In the app, press **F1** and choose **Save LaTeX package …**. Place `beamertrack.sty` beside your main TeX file, or copy it from [latex/beamertrack.sty](latex/beamertrack.sty).

```latex
\documentclass{beamer}
\usepackage{beamertrack}

\begin{document}
\begin{frame}{Measuring a pendulum}
  \btplaytime{01:30}
  \btnote{Ask the audience to estimate the period first.}
  How long does one swing take?
  \pause
  Time ten swings and divide by ten.
\end{frame}
\end{document}
```

Compile the talk and keep the generated `.btrack` file next to the PDF. The example above divides 90 seconds across two overlays. Use `\btnote<2>{...}` for a note on the second overlay only.

| Command | Use |
| --- | --- |
| `\btnote{Explain the result.}` | Add a speaker note. Use `\btnote<2>{...}` for the second overlay only. |
| `\btplaytime{01:30}` | Give the frame 90 seconds of speaking time, shared across its overlays. |
| `\btbackup` | Keep the frame in the PDF and start with all its overlays disabled in BeamerTrack. |
| `\btlinkedvideo[width=.7\linewidth]{poster.jpg}{clip.mp4}` | Link a video. Share the clip at the same path relative to the PDF. |
| `\btembeddedvideo[width=.7\linewidth]{poster.jpg}{clip.mp4}` | Embed a video with pdfLaTeX or LuaLaTeX. |
| `\btanimation[autoplay,loop]{2}{\fbox{A}\newframe\fbox{B}}` | Play two frames per second with the LaTeX package `animate`. Compile twice. |

The [example project](demo/src/main.tex) includes the slide sources, [finished PDF](demo/demo.pdf), [timing and notes](demo/demo.btrack) and [linked video](demo/demo.mp4). To rebuild it, run `make -C demo` with pdfLaTeX, Beamer, Latin Modern, TikZ, standalone and animate installed.

## Repository

| Directory | Contents |
| --- | --- |
| [frontend](frontend) | Presenter and audience windows, PDF.js rendering, translations and UI tests |
| [src-tauri](src-tauri) | Rust backend, native windows and installer configuration |
| [latex](latex) | Beamer package and compiler integration tests |
| [demo](demo) | Example presentation, source slides and media |
| [docs](docs) | Release instructions, screenshots and asset credits |

See [CONTRIBUTING.md](CONTRIBUTING.md) for the test commands. Original BeamerTrack code and assets are available under the [Zero-Clause BSD license](LICENSE). You can use, modify and redistribute them for any purpose. Third-party components retain their own licenses. [Third-party notices](THIRD_PARTY_NOTICES.md) · [Asset credits](docs/ASSETS.md)
