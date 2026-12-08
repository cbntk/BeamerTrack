// SPDX-FileCopyrightText: 2026 BeamerTrack contributors
// SPDX-License-Identifier: 0BSD

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("../", import.meta.url));

function compile(t, compiler, source, { passes = 1, assets = [] } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "beamertrack-tex-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "test.tex"), source);
  for (const asset of assets) {
    copyFileSync(new URL(asset === "poster.jpg" ? asset : "../../demo/" + asset, import.meta.url), join(cwd, asset));
  }
  let result;
  for (let pass = 0; pass < passes; pass++) {
    result = spawnSync(compiler, ["-interaction=nonstopmode", "-halt-on-error", "test.tex"], {
      cwd,
      env: { ...process.env, TEXINPUTS: packageDir + delimiter + (process.env.TEXINPUTS ?? "") },
      encoding: "utf8",
      timeout: 90000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) break;
  }
  return { cwd, result };
}

for (const compiler of ["pdflatex", "lualatex"]) {
  test(compiler + " embeds clips, keeps linked clips relative and creates animation frames", (t) => {
    const { cwd, result } = compile(t, compiler, String.raw`\documentclass{beamer}
\usepackage{beamertrack}
\usepackage[autoplay]{animate}
\begin{document}
\begin{frame}
  \btlinkedvideo[width=2cm]{poster.jpg}{demo.mp4}
  \btembeddedvideo[width=2cm]{poster.jpg}{demo.mp4}
\end{frame}
\begin{frame}
  \btanimation[loop,method=widget]{4}{\fbox{A}\newframe\fbox{B}}
  \btanimation[method=widget]{8}{\multiframe{3}{i=1+1}{\fbox{\i}}}
\end{frame}
\begin{frame}
  \BeamerTrackVideo[width=2cm]{poster.jpg}{demo.mp4}
  \BeamerTrackEmbeddedVideo[width=2cm]{poster.jpg}{demo.mp4}
\end{frame}
\end{document}`, { passes: 2, assets: ["poster.jpg", "demo.mp4"] });
    assert.equal(result.status, 0, result.stdout.slice(-3000));

    const pdf = JSON.parse(execFileSync("qpdf", ["--json", "--json-stream-data=none", "--warning-exit-0", "--no-warn", "test.pdf"], { cwd }));
    const object = ref => pdf.qpdf[1]["obj:" + ref].value;
    const annotations = page => {
      const entries = object(page.object)["/Annots"];
      return (Array.isArray(entries) ? entries : object(entries)).map(object);
    };
    assert.equal(pdf.pages.length, 3);
    const clip = readFileSync(join(cwd, "demo.mp4"));
    for (const page of [pdf.pages[0], pdf.pages[2]]) {
      const movies = annotations(page).filter(a => a["/Subtype"] === "/Movie");
      assert.equal(movies.length, 2);
      assert.equal(movies[0]["/Movie"]["/F"], "u:demo.mp4");
      const spec = object(movies[1]["/Movie"]["/F"]);
      const [streamId] = spec["/EF"]["/F"].split(" ");
      const embedded = execFileSync("qpdf", ["--show-object=" + streamId, "--filtered-stream-data", "test.pdf"], { cwd });
      assert.deepEqual(embedded, clip);
    }
    const names = annotations(pdf.pages[1]).map(a => a["/T"]).filter(name => /^u:\d+\.\d+$/.test(name));
    assert.deepEqual(names.sort(), ["u:0.0", "u:0.1", "u:1.0", "u:1.1", "u:1.2"]);
  });

  test(compiler + " writes UTF-8 notes and frame budgets for each overlay", (t) => {
    const { cwd, result } = compile(t, compiler, String.raw`\documentclass{beamer}
\usepackage{beamertrack}
\begin{document}
\begin{frame}{First}
  \btplaytime{01:05}
  \btbackup
  \btnote{Hello, 東京.}
  \btnote<2>{An \textbf{example}.}
  First \pause Second
\end{frame}
\begin{frame}[fragile,noframenumbering,bt=23]{Code}
\note{Ordinary Beamer note.}
\begin{verbatim}
  example
\end{verbatim}
\end{frame}
\frame{\btplaytime{3.5}Fractional}
\frame{Default}
\end{document}`);
    assert.equal(result.status, 0, result.stdout.slice(-3000));
    const entries = readFileSync(join(cwd, "test.btrack"), "utf8")
      .trimEnd().split("\n").map(line => JSON.parse(line));
    const notes = entries.map(({ notes_tex_hex }) => Buffer.from(notes_tex_hex, "hex").toString("utf8"));
    assert.deepEqual(entries.map(row => row.page), [1, 2, 3, 4, 5]);
    assert.equal(entries[0].frame, entries[1].frame);
    assert.equal(new Set(entries.map(row => row.frame)).size, 4);
    assert.deepEqual(entries.map(row => row.seconds), [65, 65, 23, 3.5, 60]);
    assert.deepEqual(entries.map(row => row.disabled), [true, true, false, false, false]);
    assert.deepEqual(notes, [
      "Hello, 東京.",
      String.raw`Hello, 東京.\par An \textbf {example}.`,
      "Ordinary Beamer note.",
      "",
      "",
    ]);
  });
}

for (const time of ["0", "00:00", "01:60", "-5", "later"]) {
  test("invalid frame budget " + time, (t) => {
    const { result } = compile(t, "pdflatex", String.raw`\documentclass{beamer}
\usepackage{beamertrack}
\begin{document}
\frame{\btplaytime{VALUE}Slide}
\end{document}`.replace("VALUE", time));
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Speaking time must be positive/);
  });
}
