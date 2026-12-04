# Contributing

Follow the setup steps in the [README](README.md#build-the-app-yourself), then run `npm start` for the desktop development build. Include your operating system, BeamerTrack version and a small presentation you can share when reporting a bug.

## Checks

From the repository root, run the type check and production build before the browser test. The browser test opens the bundled PDF and exercises timing, notes, drawing tools and language switching.

```sh
npm ci
npm run build
npm test
npx playwright-core install chromium --only-shell
npm run test:ui
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

The LaTeX integration tests require pdfLaTeX, LuaLaTeX, Beamer, animate and qpdf. Run them with `node --test latex/tests/plugin.test.mjs`.

Write interface text in English and add translations to [the German language pack](frontend/locales/de.json). Keep placeholders such as `{page}` in every translation.

Contributions are licensed under 0BSD. The project does not require a separate copyright assignment or contributor license agreement.
