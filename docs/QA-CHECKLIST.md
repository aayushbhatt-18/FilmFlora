# Manual check before a release

Do this by hand on each system, with the installed app and your own footage. Tick a line only after seeing it work. Lines marked (auto) are also covered by the automated tests on Windows.

Before a release, also run `npm run test:all` on a computer with a graphics card: GitHub's Linux and Windows machines have none and skip playback and export.

## Install

1. [ ] The installer opens, lets you choose a folder, and finishes.
2. [ ] The app starts from the desktop shortcut and the Start menu (macOS: from Applications).
3. [ ] The icon is sharp in the taskbar or dock.
4. [ ] Double-clicking a `.ffproj` file opens it.
5. [ ] Doing so while FilmFlora is open uses the same window.
6. [ ] Removing the app keeps your projects.

- [ ] With an older version installed and a newer one published: Update appears, downloads, asks about unsaved work, and the new version opens.

## Import

7. [ ] A phone video plays the right way up.
8. [ ] A file with Hindi or other non-English letters in its name imports.
9. [ ] A 4K video imports, and a proxy is made. (auto)
10. [ ] A video with a changing frame rate stays in sync to its end.
11. [ ] A damaged file gives a clear message. (auto)
12. [ ] Dropping a folder on the media panel imports its files.

## Timeline

13. [ ] Drag a clip between tracks; its sound follows. (auto)
14. [ ] Trim both edges, with Ripple off and on. (auto)
15. [ ] Alt+drag an edge rolls; Alt+drag the clip slips. (auto)
16. [ ] Snapping catches the playhead and clip edges. (auto)
17. [ ] Split, copy, paste, delete, ripple delete. (auto)
18. [ ] Undo every change you made, then redo them all. (auto)
19. [ ] Make a compound clip, open it, change it, go back. (auto)
20. [ ] Scroll and zoom a project with 100 or more clips: it stays smooth.

- [ ] Drop an effect on a clip, change it, replace it, delete it. (auto)
- [ ] Drop a transition on a cut, change its length from both edges, replace it, delete it. It covers the end of one clip and the start of the next. (auto)
- [ ] Select clips with Ctrl+click and with a rectangle, and drag them together. (auto)
- [ ] Do the drags above with a real mouse and with a touchpad.

## Preview

21. [ ] Play ten minutes of talking: lips and sound stay together.
22. [ ] Click around the ruler quickly during playback.
23. [ ] J, K and L shuttle backwards, stop and forwards.
24. [ ] Two pictures on top of a video, with two effects, play smoothly.
25. [ ] Unplug headphones during playback: the app keeps working.
26. [ ] Turn GPU Acceleration off and on again.

## Looks, titles and sound

27. [ ] Add five transitions and drag their length.
28. [ ] Add five effects and five filters. (auto)
29. [ ] Import a `.cube` LUT. (auto)
30. [ ] Add a title over a video: it appears on top.
31. [ ] Type Hindi, Arabic and emoji in a title.
32. [ ] Import and export an SRT subtitle file. (auto)
33. [ ] Animate position with three keyframes and a curve. (auto)
34. [ ] Record a voiceover with a real microphone.
35. [ ] Record the screen with its sound, and the webcam.
36. [ ] Duck music under speech; remove noise from a recording.

## Advanced and AI

37. [ ] Key out a real green screen.
38. [ ] Track a moving object and attach a title.
39. [ ] Stabilize a shaky clip.
40. [ ] Remove a model, then start captions: the download shows its progress.
41. [ ] Stop a model download halfway, then try again.
42. [ ] Caption a clip of real speech.
43. [ ] Cut out a real person from their background.

## Export

44. [ ] Export MP4 at 1080p and play it in another program.
45. [ ] Export 4K with Hardware Encoding on.
46. [ ] Compare one frame of the export with the preview. (auto)
47. [ ] Cancel halfway: no broken file is left. (auto)
48. [ ] Export to a full disk or a folder without permission: the message is clear.
49. [ ] Queue two exports.
50. [ ] Export GIF, MP3 and a PNG sequence. (auto)

## Projects

51. [ ] Save, close, reopen: nothing changed. (auto)
52. [ ] Close with unsaved work: the app asks. (auto)
53. [ ] End the app from the task manager, start it, restore the work. (auto)
54. [ ] Move the media, open the project, locate one file. (auto)
55. [ ] Start from a template and fill it with your own pictures. (auto)
56. [ ] Change the language and restart. (auto)
57. [ ] Change a keyboard shortcut, then use it. (auto)
58. [ ] Edit for 30 minutes and watch the memory use: it levels off.

## macOS and Linux only

59. [ ] macOS asks for camera, microphone and screen recording permission.
60. [ ] The menus use ⌘ instead of Ctrl.
61. [ ] The app runs on both an Intel and an Apple Silicon Mac.
62. [ ] The AppImage starts on a fresh Ubuntu.
