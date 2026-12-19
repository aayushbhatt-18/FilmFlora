<p align="center"><img src="resources/icon.png" width="112" alt="FilmFlora logo"></p>

# FilmFlora

A free, open-source video editor for your desktop. Built with Electron, React and TypeScript.

## Overview

FilmFlora is a multi-track editor for short films, social clips and tutorials. You import footage, arrange it on a timeline, add titles, effects and sound, and export a file. Everything, including the AI tools, runs on your own computer. Nothing about you or your projects is sent anywhere. The app only goes online to look for a new version, which you can turn off, and to download a model or an update you ask for.

> **Status: 0.2.1, early.** Developed and tested on Windows 11 only. The macOS and Linux builds are configured but have never been run. See [Development status](#development-status).

## Key features

- **Media:** imports common video, audio and picture files; thumbnails, waveforms and lightweight proxies are made in the background.
- **Timeline:** drag, trim, ripple, roll, slip, snapping, multi-selection, linked audio, compound clips, markers, speed ramps, undo history.
- **Preview:** WebGL2 compositor with sound as the master clock. A simpler Canvas 2D preview takes over without WebGL2.
- **Inspector:** keyframes with Bezier curves, crop, handles on the picture, saved presets.
- **Looks:** 40 transitions and 47 effects that you drop on clips and edit on the timeline, filters, LUT import, colour wheels, curves, colour match.
- **Titles and stickers:** animated title presets, text on a path, Lottie import, subtitle editor with SRT import and export.
- **Audio:** mixer, equalizer, ducking, noise removal, pitch, beat detection, voiceover, screen and webcam recording.
- **Advanced:** chroma key, masks, motion tracking, stabilization, split screen.
- **AI tools, all on this computer:** captions, background and object cutout, scene, silence and highlight detection, reframing, text to speech. Models are downloaded only when asked for.
- **Export:** MP4, MOV, WebM, GIF, audio and picture formats, hardware encoders with software fallback, a queue.
- **Projects:** `.ffproj` files, templates, recent projects, autosave with crash recovery, finding moved media.
- **Updates:** an Update button appears when a new version is published, and installs it.
- **Preferences:** seven languages, three dark themes, cache location, editable keyboard shortcuts.

## Screenshots

![The editor with clips, a transition and effects on the timeline](docs/screenshots/editor.png)

| Welcome screen | Export |
| --- | --- |
| ![Recent projects and templates](docs/screenshots/welcome.png) | ![Export settings](docs/screenshots/export.png) |

## Tech stack

| Part | Used |
| --- | --- |
| App | Electron, electron-vite, electron-builder |
| Interface | React 18, TypeScript, Tailwind CSS 4, Radix UI, Zustand |
| Preview | WebGL2 compositor, Web Audio |
| Media | FFmpeg and FFprobe as separate programs |
| AI | ONNX Runtime, whisper.cpp |
| Tests | Vitest, Playwright, oxlint |

## Installation

There are no ready-made downloads yet. You need [Git](https://git-scm.com), [Node.js](https://nodejs.org) 22.12 or newer, and about 1.5 GB of free space (3 GB to build an installer).

```bash
git clone <address of this repository>
cd <the new folder>
npm ci
```

`npm ci` also downloads Electron and FFmpeg, so it needs an internet connection. No accounts, keys or services are needed.

## Development setup

```bash
npm run dev          # starts the app with hot reload
```

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks the types |
| `npm run lint` | Checks the code with oxlint |
| `npm test` | Unit and FFmpeg integration tests; sample media is generated |
| `npm run test:e2e` | Builds, then drives the real app with Playwright |
| `npm run test:all` | All of the above |
| `npm run test:packaged` | Tests the packaged Windows app; run `dist:win` first |
| `npm run notices` | Rewrites `THIRD-PARTY-NOTICES.md` |

### How the code is organised

```
src/
  main/       Electron main process: windows, files, projects, settings
    media/    FFmpeg: probing, thumbnails, waveforms, proxies, the ffmedia:// protocol
    export/   Encoding, hardware encoder detection
    ai/       Models and the AI worker process
  preload/    The typed API the interface sees as window.filmflora
  shared/     Types used everywhere: project model, IPC contract, project file format
  engine/     Editing logic as pure functions
  renderer/   The React interface
tests/
  unit/ integration/ e2e/ packaged/
```

- The interface runs sandboxed. Every channel to the main process is declared once, in `src/shared/ipc.ts`.
- FFmpeg runs as child processes with argument lists, never through a shell.
- Preview and export draw frames with the same compositor.
- Text in the interface is written in English; `src/renderer/src/i18n/strings.ts` holds the translations.

## Environment configuration

Nothing has to be configured, and there is no `.env` file. These variables are optional:

| Variable | Purpose |
| --- | --- |
| `FILMFLORA_FFMPEG`, `FILMFLORA_FFPROBE` | Use your own FFmpeg and FFprobe |
| `FILMFLORA_AI_CPU` | Run AI models on the processor only |
| `FILMFLORA_TEST_MODELS` | Folder with the model files listed in `src/shared/ai.ts`; without it the tests of the AI models are skipped |
| `FILMFLORA_TEST_ARGS`, `FILMFLORA_TEST_WINDOW` | Extra switches and a window size for the app tests, e.g. `--disable-gpu` and `1100x728` |
| `FILMFLORA_TEST_SLOW` | Runs the app tests as if the processor were this many times slower, e.g. `6` |
| `FILMFLORA_EXE` | The app that `npm run test:packaged` tests |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Certificate for signing on Windows |
| `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Signing and notarizing on macOS |

Without a certificate the installers are built unsigned, with a warning. Windows SmartScreen then warns people who open them, and macOS refuses to open the app normally. Never commit certificates or passwords.

## Build and run

```bash
npm run build        # type-checks and bundles to out/
npm run preview      # runs that bundle
npm run dist:win     # makes an installer in release/<version>/
```

`dist:mac` makes a DMG and `dist:linux` an AppImage. Build each on its own system.

## Releasing a version

Installed apps look at the [releases](https://github.com/aayushbhatt-18/FilmFlora/releases) of this repository. When the newest one has a higher version than theirs, they show the Update button.

1. Raise `version` in `package.json` and describe the changes in `CHANGELOG.md`.
2. Run `npm run dist:win`.
3. Make a GitHub release with the tag `v<version>` and attach three files from `release/<version>/`: the `.exe`, its `.blockmap` and `latest.yml`. Without `latest.yml` the app finds nothing. Attached files are release assets, so GitHub counts the downloads of each.
4. Link `FFMPEG-SOURCES.md` in the release's description. Run `npm run sources` first to see that its links still work.

Updates can only be found while the repository is public. To publish somewhere else, change `publish` in `electron-builder.yml` before building. On macOS the app has to be signed to update itself; attach the `.zip` files and `latest-mac.yml` too. On Linux, attach the AppImage and `latest-linux.yml`.

## Usage

1. Choose an aspect ratio or a template on the welcome screen.
2. Import files, or drop them on the media panel.
3. Drag clips to the timeline. Drop transitions on cuts and effects on clips. A transition plays half over the end of one clip and half over the start of the next.
4. Click a clip, a transition or an effect to change it in the Inspector. Right-click for more.
5. Press Space to play and Ctrl+S to save.
6. Choose Export.

Ctrl+click or drag a rectangle to select several clips. Dragging a clip never overwrites another one; press Shift while dragging to overwrite. Help → Keyboard Shortcuts lists every shortcut, and Preferences lets you change them.

Projects are `.ffproj` files. They refer to your media and don't contain it.

### Troubleshooting

- **The preview is slow:** turn on Auto Proxies in Preferences → Performance, or lower the preview quality under the player.
- **The preview looks simplified:** WebGL2 isn't available, or GPU Acceleration is off in Preferences → Performance.
- **"Media missing":** files were moved or renamed. Choose Locate on the file; others in the same folder are found with it.
- **The disk is filling up:** Preferences → Performance → Clear Cache. Your own files are never touched.
- **Something went wrong:** Help → Open Logs Folder.

## Development status

The planned features are built and covered by automated tests on Windows. The [manual checks](docs/QA-CHECKLIST.md) have not been done, so don't rely on it yet for work you can't repeat. [docs/AUDIT.md](docs/AUDIT.md) records what was checked.

Known limitations:

- macOS and Linux builds, and signing on any system, are untested.
- Only numeric properties can have keyframes.
- The Canvas 2D fallback approximates colour and effects.
- On speed ramps, pitch follows the speed.
- Speech recognition runs on the processor, not the graphics card.
- HDR proxies are not tone-mapped.
- Intel, AMD and Apple hardware encoders are untested; NVIDIA works.
- Stock media are drawn backgrounds, not filmed footage.
- Translations cover the most visible texts and have not been checked by native speakers. Messages with names or numbers stay in English.
- Transitions use the footage around the cut. Where a file has none left, its first or last picture stands still.
- The last step of an update, replacing the installed app, has only been tested with a stand-in installer. Updates on macOS and Linux are untested.
- There is no crash-report server.

## Roadmap

Ideas, without dates:

- Test and fix the macOS and Linux builds
- Signed installers
- More transitions and effects
- Keyframes for more kinds of properties
- Reviewed translations
- A light theme and a guided tour

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## Licence

FilmFlora's code is under the [MIT licence](LICENSE).

Installers also contain FFmpeg builds under the GNU General Public License, version 3. Whoever distributes an installer has to offer the source code of those builds too: [FFMPEG-SOURCES.md](FFMPEG-SOURCES.md) links all of it. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) has every other licence.

## Acknowledgements

FilmFlora stands on [FFmpeg](https://ffmpeg.org), [Electron](https://www.electronjs.org), [React](https://react.dev), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [ONNX Runtime](https://onnxruntime.ai), [RNNoise](https://jmvalin.ca/demo/rnnoise/), [Lucide](https://lucide.dev), [Radix UI](https://www.radix-ui.com), [lottie-web](https://github.com/airbnb/lottie-web), the Inter and JetBrains Mono fonts, and the people who trained and published the AI models.

FilmFlora is an independent project. It is not affiliated with or endorsed by the makers of any other video editor.
