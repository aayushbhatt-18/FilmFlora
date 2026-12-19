# Changelog

## Unreleased

- A long project name no longer covers the Help menu in a small window, which happened on a Mac.
- Dragging clips is smoother on slow computers: only what changes is drawn again.
- Screen recording asks again when the system has no picture of the screen yet, instead of saying it isn't allowed.

## 0.2.1

- FFprobe is now version 6.1.1, from the same build as FFmpeg.
- `FFMPEG-SOURCES.md` links the exact source code of FFmpeg and of every library in it. It also comes with the installer.

## 0.2.0

- A transition now plays across the cut: half over the end of the first clip, half over the start of the second. Both edges can be dragged. Transitions in existing projects move the same way.
- An Update button appears when a new version is published; it downloads and installs it. Automatic checks can be turned off in Preferences.
- Messages at the bottom of the window no longer block the timeline under them.
- Installers no longer contain the project's source folder.
- Uninstalling also removes the saved copy of the installer when FilmFlora was installed for all users.

## 0.1.0

First complete version.

### Changed before release

- Effects show on clips on the timeline, where they can be selected, edited, replaced and removed.
- Transitions show on the timeline with their length. They can be selected, lengthened, replaced and deleted without touching the clips.
- The place where something will land is highlighted while dragging it.
- Dragging a clip no longer overwrites others; hold Shift to overwrite.
- The selection rectangle can start anywhere below the tracks, scrolls, and selects live.
- Changing a clip's speed keeps later clips and their sound together.
- A transition can't become longer than half its clip after a split or a speed change.
- Library tabs that don't fit can be reached with arrows.
- Music, imports and speech that finish after another project was opened no longer end up in that project.
- Playback waits for the picture to be ready, so it no longer starts out of step with the sound after a jump.

### Features

- Import of video, audio and pictures, with thumbnails, waveforms and proxies.
- Timeline editing: drag, trim, ripple, roll, slip, snapping, compound clips, speed ramps, undo history.
- WebGL2 preview that follows the sound.
- Keyframes, crop, masks, chroma key, motion tracking, stabilization, split screen.
- 40 transitions, 47 effects, filters, LUTs and colour tools.
- Titles, stickers, subtitles.
- Audio mixer, equalizer, ducking, noise removal, beat detection, voiceover, screen and webcam recording.
- AI tools that run on your own computer.
- Export to video, GIF, sound and picture files, with hardware encoders and a queue.
- Project files, templates, autosave, crash recovery, finding moved media.
- Preferences: seven languages, three themes, editable keyboard shortcuts.
- Installer for Windows. DMG and AppImage are configured but untested.
