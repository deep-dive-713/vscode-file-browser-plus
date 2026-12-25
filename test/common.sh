# Shared by the test scripts. Sets ROOT (the repository) and WORK (where tests write).
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WORK=${FBP_WORK:-$ROOT/test/.work}
mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd)
# VS Code on Windows needs Windows paths.
native() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
