# Security

## Supported versions

Only the latest version gets fixes. Installed apps show an Update button when one is published.

## Report a problem

Don't open a public issue. Use **Security → Report a vulnerability** on the repository's GitHub page, and describe how to reproduce the problem and what it allows.

## What the app does to stay safe

- The interface runs in Chromium's sandbox without Node.js. It reaches the main process only through the channels in `src/shared/ipc.ts`, and only from the app's own page.
- Media is served to the interface by an internal address that covers imported files and the app's cache, nothing else.
- FFmpeg is started with lists of arguments, never through a shell.
- Downloaded AI models are fixed to one version and checked against a SHA-256 sum.
- Updates come from this project's GitHub releases and are checked against the published SHA-512 sum. As long as installers are unsigned, whoever controls the releases controls the updates.
- The packaged app refuses debugger and `NODE_OPTIONS` arguments and checks its own archive.

## Keep in mind

- Media files are decoded by FFmpeg 6.1.1 and Chromium. Decoders have had security holes, so be careful with files from people you don't trust.
- Installers are unsigned unless whoever builds them supplies a certificate. Only install files from a source you trust.
- The app contacts the network only to look for a new version on GitHub (which can be turned off in Preferences), and to download an update or an AI model you ask for.
