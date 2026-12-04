# Asset credits

The original BeamerTrack icon is shared by the desktop launcher and the frontend. Regenerate the desktop icon formats with `npm run tauri -- icon public/beamertrack.svg`. [Editable SVG](../public/beamertrack.svg) · [Desktop icons](../src-tauri/icons)

The example talk uses an original Beamer theme. Its PDF embeds subsets of Latin Modern. [Theme](../demo/src/theme.tex) · [Slides](../demo/src/slides) · [Font license](../LICENSES/Latin-Modern-GUST.txt)

The five-second demo video uses FFmpeg’s testsrc2 pattern and a synthetic 440 Hz tone. Generate the clip from the repository root with this command. Encoder versions can change the resulting bytes.

```sh
ffmpeg -f lavfi -i "testsrc2=size=960x400:rate=24" \
  -f lavfi -i "sine=frequency=440:sample_rate=44100" \
  -t 5 -c:v libx264 -preset slow -crf 28 -pix_fmt yuv420p \
  -c:a aac -b:a 64k -movflags +faststart demo/demo.mp4
```

The demo poster is a TikZ drawing. The JPEG poster used by the LaTeX tests shows the first frame from the demo clip at 720 × 300 pixels. The moving dot on slide five uses twelve TikZ frames played with the LaTeX animate package. [Video](../demo/demo.mp4) · [Poster source](../demo/assets/poster.tex)

The [timing animation](timing-demo.webp) shows the bundled example with its total duration set to 15 seconds. Its warning thresholds are one second for yellow and two seconds for red. The still images show an early-slide warning in light and dark mode. The icon, original demo artwork and captures are licensed under 0BSD.
