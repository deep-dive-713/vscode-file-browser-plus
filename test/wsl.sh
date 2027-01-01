#!/usr/bin/env bash
# Run suites in Linux under WSL, with a VS Code for Linux and the libraries that it needs, put in
# /tmp without installing them. From Windows, after test/build.sh:
#   wsl -e bash test/wsl.sh 4 12
# One at a time, as two windows at once made VS Code crash there.
. "$(dirname "$0")/common.sh"
VERSION=${FBP_VSCODE_VERSION:-1.151.1}
VSC=/tmp/fbp-vsc
LIBS=/tmp/fbp-libs
if [ ! -x $VSC/VSCode-linux-x64/code ]; then
  mkdir -p $VSC
  curl -sL "https://update.code.visualstudio.com/$VERSION/linux-x64/stable" | tar xz -C $VSC
fi
if [ ! -d $LIBS/root ]; then
  mkdir -p $LIBS/deb
  (
    cd $LIBS/deb
    packages="libnspr4 libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libxkbcommon0 libasound2 libatspi2.0-0"
    for p in $(apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts \
      --no-breaks --no-replaces --no-enhances $packages 2>/dev/null | grep '^[a-z0-9]' | sort -u); do
      dpkg -s "$p" >/dev/null 2>&1 || apt-get download "$p" >/dev/null 2>&1
    done
    for d in *.deb; do dpkg -x "$d" $LIBS/root; done
  )
fi
export LD_LIBRARY_PATH=$LIBS/root/usr/lib/x86_64-linux-gnu PATH="$LIBS/root/usr/bin:$PATH"
export DONT_PROMPT_WSL_INSTALL=1
unset WAYLAND_DISPLAY
failed=0
for suite in "$@"; do
  case $suite in
    20A | 20B) file=run20.js part=${suite#20} ;;
    *) file=run$suite.js part= ;;
  esac
  # On the Linux disk: the Windows one shows other permissions and is slow.
  R=/tmp/fbp-run$suite
  rm -rf $R
  mkdir -p $R/ws
  cp -r "$WORK/dev" $R/dev
  # As in run.sh.
  if [ "$suite" != 38 ]; then
    mkdir -p $R/ud/User
    echo '{ "file-browser-plus.startIn": "currentFile" }' > $R/ud/User/settings.json
  fi
  cp "$ROOT/test/suites/$file" $R/
  port=$((9700 + RANDOM % 200))
  FBP_PART=$part FBP_KEEP=1 FBP_PORT=$port FBP_OUT=$R/out.txt \
    timeout 100 $VSC/VSCode-linux-x64/code --no-sandbox --disable-gpu --user-data-dir=$R/ud \
    --extensions-dir=$R/ex --skip-welcome --disable-workspace-trust \
    --remote-debugging-port=$port --extensionDevelopmentPath=$R/dev \
    --extensionTestsPath=$R/$file $R/ws > $R/log.txt 2>&1
  echo "run$suite (Linux): $(grep -c '^ok' $R/out.txt 2>/dev/null) ok"
  grep -E '^(NG|EXC)' $R/out.txt 2>/dev/null | cut -c1-600 | grep . && failed=1
  grep -q '^ok' $R/out.txt 2>/dev/null || { tail -5 $R/log.txt; failed=1; }
  rm -rf $R
done
exit $failed
