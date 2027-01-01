#!/usr/bin/env bash
# Build the extension for the tests into $WORK/dev, with its internals reachable from the suites,
# and make the files that the suites list.
. "$(dirname "$0")/common.sh"
set -e
DEV=$WORK/dev
rm -rf "$DEV/out"
mkdir -p "$DEV/node_modules/@bodil"
rm -rf "$DEV/l10n"
cp -r "$ROOT/package.json" "$ROOT"/package.nls*.json "$ROOT/l10n" "$DEV/"
(cd "$ROOT" && tsc -p . --outDir "$DEV/out")
[ -d "$DEV/node_modules/ignore" ] || {
  cp -rL "$ROOT/node_modules/ignore" "$DEV/node_modules/"
  cp -rL "$ROOT/node_modules/@bodil/opt" "$DEV/node_modules/@bodil/"
}
echo >> "$DEV/out/extension.js"
cat >> "$DEV/out/extension.js" <<'JS'
Object.defineProperty(exports, "active", { get: () => browser_1.active, configurable: true });
exports._vscode = vscode;
exports._perm = require("./permissions");
exports._keys = require("./keys");
JS
printf '\nexports._measured = () => measured && measured.name;\n' >> "$DEV/out/columns.js"
printf '\nexports.askAndChmod = askAndChmod; exports.confirmChmod = confirmChmod;\n' >> "$DEV/out/permissions.js"

# The folder that the older suites list. Empty folders can't be kept in Git, so it is made here.
FX=$WORK/fx
rm -rf "$FX"
mkdir -p "$FX/node_modules/p" "$FX/src/lib"
printf 'node_modules\n' > "$FX/.gitignore"
printf '1\n' > "$FX/Ex_1.txt"
printf '2\n' > "$FX/Ex_2.txt"
printf '10\n' > "$FX/Ex_10.txt"
printf 'big\n' > "$FX/node_modules/p/f"
printf 'hi\n' > "$FX/README.md"
printf 'x\n' > "$FX/src/in.txt"
for f in test_a test_bb test_ccc; do printf 't\n' > "$FX/$f.txt"; done
# For folder-size.js, which runs without VS Code.
(cd "$ROOT" && esbuild src/stat.ts --bundle --platform=node --external:vscode \
  --outfile="$DEV/stat.js" --log-level=error)
echo "built $DEV"
