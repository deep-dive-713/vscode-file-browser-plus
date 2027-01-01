# Tests

Each suite opens VS Code with the extension and drives the file list, through its commands and the
Chrome DevTools protocol of the window. Run them from the repository with Git Bash (Windows) or bash.

```bash
bash test/run.sh             # all suites, one after another
bash test/run.sh 4 12        # some of them
bash test/run.sh bench       # how long listing, typing and folder sizes take
bash test/package.sh         # the VSIX that would be published
node test/folder-size.js node_modules   # folderSize() against a plain count
wsl -e bash test/wsl.sh 4 12 # in Linux under WSL, after test/build.sh
```

- `FBP_CODE` is the VS Code program, if it is not where `run.sh` looks for it.
- The build goes to `test/.work` (`FBP_WORK`), and what the VS Code windows write to a temporary
  folder (`FBP_RUNS`).
- To run two at the same time, build once, then run each with `FBP_NO_BUILD=1`.
- `FBP_SLOW=2` makes the pauses between the steps twice as long, for a slow computer. What the suites
  check stays the same.
- The suites expect English texts. All but 2 and 4 start VS Code with `--locale=ja`, but without a
  language pack its texts, and those of the extension, stay English. Suite 36 checks the Japanese
  texts, with an empty language pack (`language-pack.json`).
- `node test/l10n.js` checks that each translation is complete and has the same placeholders as the
  source. It is a part of `npm run check`.
- GitHub runs all of this on Windows, Linux and macOS (`.github/workflows/test.yml`). A new suite goes
  into `run.sh` and into the `suites` there. The results and screenshots are kept with each run.
  `retry.yml` starts jobs again that GitHub gave up on before they started, up to three times.
- `sleep()` in the suites also waits until the window has handled what it was sent, so that a late report
  of the selected item doesn't undo what the suite selects next. `pause()` only waits.

## Adding a language

1. Save the output of `node test/l10n.js --list` as `l10n/bundle.l10n.<language>.json`, and copy
   `package.nls.json` to `package.nls.<language>.json`. The languages are those of VS Code, such as
   `ko` or `zh-cn`.
2. Translate the values. Keep the keys, the placeholders such as `{0}`, and what is in backquotes.
3. `npm run check` tells what is missing. Nothing else has to be changed. The English keywords next to
   the actions (`src/keywords.ts`) are the same in every language.
