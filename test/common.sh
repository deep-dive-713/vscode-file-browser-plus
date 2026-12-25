# Shared by the test scripts. Sets ROOT (the repository), WORK (the build and the files that the
# suites list) and RUNS (the settings folders and results of the VS Code windows).
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WORK=${FBP_WORK:-$ROOT/test/.work}
mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd)
# Outside the repository, as vsce can't read some files that VS Code leaves there.
RUNS=${FBP_RUNS:-${TMPDIR:-/tmp}/file-browser-plus-test}
mkdir -p "$RUNS"
# VS Code on Windows needs Windows paths.
native() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
