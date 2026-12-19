# Contributing

Bug reports, fixes and ideas are welcome.

## Report a bug

Open an issue with:

- what you did, what you expected, and what happened
- your system and graphics card
- the log (Help → Open Logs Folder). Read it first: it can contain file names.

Report security problems as described in [SECURITY.md](SECURITY.md), not in an issue.

## Change the code

1. Fork and clone the repository, then follow [Installation](README.md#installation).
2. Make a branch for one change. For a large one, open an issue first.
3. Run `npm run test:all`. It must pass. Without a graphics card the playback and export tests are skipped, as on GitHub's Linux and Windows machines, so run them on a computer that has one.
4. Open a pull request that says what changes for the user and how you tested it.

## What to keep in mind

- Put editing logic in `src/engine` as pure functions, with a unit test.
- Test what the user does (drag, click, type) in `tests/e2e`.
- Every edit must be one undo step. Give it a name in `src/engine/history.ts`.
- Old project files must keep opening. If the format changes, raise `PROJECT_VERSION` in `src/shared/projectFile.ts` and add a migration.
- The interface has no access to files or programs. Anything it needs goes through `src/shared/ipc.ts`, and the main process checks every argument.
- Transitions, effects and filters are one file each under `src/engine/effects`; they register themselves.
- Only add pictures, sounds, fonts and code that you made or that a compatible licence allows. Don't copy other editors' names, icons or artwork.
- After changing dependencies, run `npm run notices`.
- Never commit certificates, passwords or personal media.

By contributing you agree that your work is released under the [MIT licence](LICENSE).
