# Shared by the test scripts. Sets ROOT (the repository), WORK (the build and the files that the
# suites list) and RUNS (the settings folders and results of the VS Code windows).
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WORK=${FBP_WORK:-$ROOT/test/.work}
mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd)
# Outside the repository, as vsce can't read some files that VS Code leaves there.
RUNS=${FBP_RUNS:-${TMPDIR:-/tmp}/file-browser-plus-test}
mkdir -p "$RUNS"
# Not npx, as it can't start what pnpm installs on Windows.
export PATH="$ROOT/node_modules/.bin:$PATH"
# VS Code on Windows needs Windows paths.
native() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
# Stop a program after some seconds. macOS has no timeout command.
command -v timeout >/dev/null || timeout() { perl -e 'alarm shift; exec @ARGV' "$@"; }
if [ -z "${FBP_CODE:-}" ]; then
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) FBP_CODE="$LOCALAPPDATA/Programs/Microsoft VS Code/Code.exe" ;;
    Darwin) FBP_CODE="/Applications/Visual Studio Code.app/Contents/MacOS/Electron" ;;
    *) FBP_CODE=$(command -v code) ;;
  esac
fi
# The program in the macOS app was Electron in older versions, and has another name in newer ones.
case "$FBP_CODE" in
  */Contents/MacOS/Electron) [ -x "$FBP_CODE" ] || FBP_CODE=$(ls -d "${FBP_CODE%/*}"/* | head -1) ;;
esac
