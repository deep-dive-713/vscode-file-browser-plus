#!/usr/bin/env bash
# Check the package that would be published: build the VSIX, and let a small extension run the
# commands from it in a VS Code window.
. "$(dirname "$0")/common.sh"
FBP_CODE=${FBP_CODE:-$LOCALAPPDATA/Programs/Microsoft VS Code/Code.exe}
set -e
(cd "$ROOT" && npx vsce package --no-dependencies -o "$WORK/test.vsix" >/dev/null)
rm -rf "$WORK/vsix" "$RUNS/udpackage" "$RUNS/outpackage.txt"
mkdir -p "$WORK/vsix"
python -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" \
  "$(native "$WORK/test.vsix")" "$(native "$WORK/vsix")"
(cd "$ROOT" && npx tsc -p .)
set +e
env -u ELECTRON_RUN_AS_NODE FBP_OUT="$(native "$RUNS/outpackage.txt")" timeout 40 "$FBP_CODE" \
  --user-data-dir="$(native "$RUNS/udpackage")" --extensions-dir="$(native "$RUNS/ex")" \
  --skip-welcome --skip-release-notes --disable-workspace-trust --disable-gpu \
  --extensionDevelopmentPath="$(native "$WORK/vsix/extension")" \
  --extensionDevelopmentPath="$(native "$ROOT/test/driver")" "$(native "$WORK/fx")" \
  > "$RUNS/logpackage.txt" 2>&1
cat "$RUNS/outpackage.txt"
grep -q "measured 1, all commands ran" "$RUNS/outpackage.txt"
