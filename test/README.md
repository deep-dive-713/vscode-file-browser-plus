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
- Suites 2 and 4 expect English, the others Japanese, as VS Code is started with `--locale=ja`.
