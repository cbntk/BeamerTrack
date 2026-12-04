# Release BeamerTrack

GitHub Releases publishes the tagged source tree. The CI workflow checks the desktop build for Windows, macOS and Linux. Local packaging commands are listed below.

## Before making the repository or a release public

- Review Git author, committer and tagger addresses as well as the files in the release tree. Use your GitHub-provided noreply address for public commits and tags. Git configuration changes apply to new commits. [GitHub commit email settings](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
- Inspect the packaged binaries and package metadata for build-machine paths. Rust binaries can contain paths from the compiler and dependencies. [Rust path remapping](https://doc.rust-lang.org/rustc/remap-source-paths.html)
- Before distributing installers, inspect the files in each format and include the applicable notices, licenses and corresponding source for redistributed components. The AppImage can include WebKitGTK, GStreamer, FFmpeg and codec libraries from the build environment. The inventory and notices must match the specific artifact you distribute. [GStreamer licensing](https://gstreamer.freedesktop.org/documentation/frequently-asked-questions/licensing.html)

## Prepare a version

1. Set the same version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`. Run `npm install --package-lock-only` and `cargo check --manifest-path src-tauri/Cargo.toml` and include both lockfiles in the release commit.
2. Run the [project checks](../CONTRIBUTING.md). If the demo sources changed, run `make -C demo` and include the updated PDF and schedule.
3. Push the release commit and a matching tag. For version 0.1.0, use the commands below.

```sh
git tag v0.1.0
git push origin HEAD
git push origin v0.1.0
```

The [workflow](../.github/workflows/beamertrack.yml) publishes a source release after verifying that the tag matches the app version. GitHub creates the ZIP and tar.gz source archives from the tagged commit.

Before distributing desktop installers, install each package on its target platform and check the demo, media playback, language switching and fullscreen output. Review the license and source requirements listed above. Code signing and macOS notarization require platform-specific credentials. [Windows signing](https://v2.tauri.app/distribute/sign/windows/) · [macOS signing](https://v2.tauri.app/distribute/sign/macos/)

## Build a single package locally

Run `npm ci` once. The normal build is `npm run package`. To select one format on its native platform, use one of the following commands.

| Target | Command |
| --- | --- |
| Windows setup | `npm run tauri -- build --bundles nsis -- --locked` |
| macOS disk image | `npm run tauri -- build --bundles dmg -- --locked` |
| Debian package | `npm run tauri -- build --bundles deb -- --locked` |
| Linux AppImage | `npm run tauri -- build --bundles appimage -- --locked` |
| Arch Linux package | `npm run package:arch` |

On Arch, build as a regular user with `base-devel` installed. Install the resulting package with pacman.

```sh
cd src-tauri/target/release/bundle/pacman
sudo pacman -U ./beamertrack-*.pkg.tar.zst
```

For a universal macOS build, install both Rust targets on a Mac. The DMG will appear under `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri -- build --target universal-apple-darwin -- --locked
```
