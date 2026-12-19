# Audit

What was checked before the first release, what was found, and what is still open. "Checked" means that it was run on Windows 11 (RTX 4070), unless it says otherwise.

## Security

| Topic | State |
| --- | --- |
| Interface isolation | Sandbox and context isolation on, Node.js off, strict content policy, navigation and new windows blocked |
| Channels to the main process | Declared in one file; only the app's own page may use them; arguments are checked |
| Media access | Only imported files and the cache; path tricks are refused (tested) |
| FFmpeg | Started with argument lists, never through a shell |
| Permissions | Only microphone, camera and screen, only for the app's own page |
| Packaged app | Debugger and `NODE_OPTIONS` arguments refused, archive checked for changes (tested). `RunAsNode` stays on because the AI worker needs it |
| Secrets | None in the code; signing credentials come from environment variables |
| Network | Used only to download AI models the user asks for; downloads are checked with SHA-256 |

## Dependencies

- `npm audit --omit=dev`: 0 advisories in what ships to users.
- The build tools carry 13 (12 moderate, 1 high), all below `electron-builder`. They run on a developer's computer while packaging. The high one, in `tar`, is fixed only in a new major version that `electron-builder` doesn't accept yet. The offered "fix" for the others downgrades `electron-builder`.
- React 19 exists. The app stays on React 18; moving is a project of its own.
- FFmpeg 6.1.1 and FFprobe are the versions their npm packages supply. They are not the newest.

## Performance

| Measured | Result |
| --- | --- |
| Start to welcome screen | 0.4 to 1.1 s; 5.9 s once, on the first start of a fresh build |
| Idle memory, welcome screen | 252 MB private, 421 MB counting shared memory |
| Playback over cuts, transitions and effects | about 150 pictures a second, 95 % within 7.1 ms, no black pictures |
| Export, 8 s of 1080p at 30 fps | 2.9 s in software, 2.4 s on the graphics card |
| Export compared with the preview | average difference 1.1 to 1.7 of 255 |

Not measured: integrated graphics, projects of two hours or 20 tracks, 30 minutes of editing.

## Still open

- **Never run:** macOS and Linux builds, signing on any system, Intel, AMD and Apple encoders.
- **Not done:** the [manual checks](QA-CHECKLIST.md).
- **Drag and drop:** tested with simulated drags in the real app, not with a physical mouse.
- **Undo:** renaming a project is not an undo step.
- **Size:** the interface ships as one file of 1.8 MB.
- **Not built:** automatic updates, portable version, Windows on ARM, deb and rpm, guided tour, light theme.
- **Lint:** rules that need type information are missing, because their tool doesn't support TypeScript 7 yet.
- **CI:** the GitHub Actions workflow has never run.
