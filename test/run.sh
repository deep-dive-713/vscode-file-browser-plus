#!/usr/bin/env bash
# Run suites in a VS Code window each: bash test/run.sh [suite ...]. Without suites, all of them.
# FBP_CODE: the VS Code program. FBP_WORK and FBP_RUNS: where to write (see common.sh).
# FBP_NO_BUILD=1: use the last build, for running two of these at the same time.
. "$(dirname "$0")/common.sh"
ALL="2 4 12 20A 20B 21 23 25 26 27 28 29 30 31 32 33 34 35 36 37 38"
[ -n "${FBP_NO_BUILD:-}" ] || bash "$ROOT/test/build.sh" >/dev/null || exit 1
failed=0
for suite in ${@:-$ALL}; do
  case $suite in
    20A | 20B) file=run20.js part=${suite#20} ;;
    bench) file=bench.js part= ;;
    *) file=run$suite.js part= ;;
  esac
  # A port of its own, so that two of these can run at the same time.
  port=$((9300 + $(printf '%s' "$suite" | cksum | cut -d' ' -f1) % 600))
  out=$RUNS/out$suite.txt
  ud=$RUNS/ud$suite
  rm -rf "$ud" "$out" "$out".*
  # Without the Git extension, as it asks about the repository around the listed files.
  locale=--locale=ja
  [ "$suite" = 2 ] || [ "$suite" = 4 ] && locale=
  # The others start without a language pack, so their texts stay English.
  if [ "$suite" = 36 ]; then
    mkdir -p "$ud"
    printf '{"ja":{"hash":"test","extensions":[{"extensionIdentifier":{"id":"test.language-pack-ja"},"version":"1.0.0"}],"translations":{"vscode":"%s"},"label":"ja"}}' \
      "$(native "$ROOT/test/language-pack.json")" > "$ud/languagepacks.json"
  fi
  # The extension leaves these keys to VS Code. The settings are the examples of the README.
  case $suite in
    12) keys='"ctrl+o" "cmd+o"' rest='"command": "file-browser-plus.open"' ;;
    20A | 20B)
      keys='"ctrl+shift+s" "cmd+shift+s"'
      rest='"command": "file-browser-plus.saveNewFile", "when": "editorTextFocus && resourceScheme == untitled && !notebookType"'
      ;;
    *) keys= ;;
  esac
  if [ -n "$keys" ]; then
    mkdir -p "$ud/User"
    printf '[{ "key": %s, %s }, { "key": %s, %s }]\n' "${keys% *}" "$rest" "${keys#* }" "$rest" > "$ud/User/keybindings.json"
  fi
  # Suite 38 is about where the list starts. The others expect it in the folder of the editor.
  if [ "$suite" != 38 ]; then
    mkdir -p "$ud/User"
    echo '{ "file-browser-plus.startIn": "currentFile" }' > "$ud/User/settings.json"
  fi
  timeout $((200 * ${FBP_SLOW:-1})) env -u ELECTRON_RUN_AS_NODE FBP_PART=$part FBP_KEEP=1 FBP_PORT=$port \
    FBP_FX="$(native "$WORK/fx")" FBP_OUT="$(native "$out")" \
    FBP_BIG="${FBP_BIG:-$(native "$ROOT/node_modules")}" \
    "$FBP_CODE" --user-data-dir="$(native "$ud")" \
    --extensions-dir="$(native "$RUNS/ex")" --skip-welcome --skip-release-notes \
    --disable-workspace-trust --disable-gpu --disable-extension=vscode.git --remote-debugging-port=$port $locale \
    --extensionDevelopmentPath="$(native "$WORK/dev")" \
    --extensionTestsPath="$(native "$ROOT/test/suites/$file")" "$(native "$WORK/fx")" \
    > "$RUNS/log$suite.txt" 2>&1
  if [ "$suite" = bench ]; then
    cat "$out"
    continue
  fi
  echo "run$suite: $(grep -c '^ok' "$out" 2>/dev/null) ok"
  # How close the timed checks are to their limits.
  grep -E '^ok .*\([0-9]+ ms\)' "$out" 2>/dev/null
  if grep -E '^(NG|EXC)' "$out" 2>/dev/null | cut -c1-600 | grep .; then
    failed=1
  elif ! grep -q '^ok' "$out" 2>/dev/null; then
    tail -5 "$RUNS/log$suite.txt"
    failed=1
  fi
done
exit $failed
