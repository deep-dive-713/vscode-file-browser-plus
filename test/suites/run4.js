const vscode = require('vscode'), fs = require('fs'), path = require('path'), os = require('os');
exports.run = async () => {
    const log = []; let bad = 0;
    const ck = (n, c, x = '') => { if (!c) bad++; log.push((c ? 'ok ' : 'NG ') + n + ' ' + (c ? '' : JSON.stringify(x))); };
    const pause = (ms) => new Promise((r) => setTimeout(r, ms * (process.env.FBP_SLOW || 1)));
    // Until the window has caught up too: it reports the selected item late.
    const sleep = async (ms) => { await pause(ms); await vscode.commands.executeCommand('setContext', 'fbpTest', 1); };
    const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await sleep(20); } return false; };
    const win = process.platform === 'win32', mac = process.platform === 'darwin';
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbp4-')));
    const w = (p, t) => { fs.mkdirSync(path.dirname(path.join(base, p)), { recursive: true }); fs.writeFileSync(path.join(base, p), t ?? p); };
    const rd = (p) => fs.readFileSync(path.join(base, p), 'utf8');
    const has = (p) => fs.existsSync(path.join(base, p));
    const same = (a, b) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
    try {
        w('a.txt'); w('dst/a.txt', 'old'); w('dst/keep.txt'); w('dir/one.txt'); w('dir/sub/two.txt'); w('dst/dir/other.txt'); w('deep/x/y/needle.txt'); w('deep/x/needless_long.txt'); w('node_modules/p/needle.txt'); w('.hid/needle_hidden.txt');
        for (let i = 0; i < 30; i++) w(`many/f${i}.txt`);
        const ext = vscode.extensions.getExtension('deep-dive-713.file-browser-plus'); await ext.activate();
        const m = require.cache[Object.keys(require.cache).find((k) => /out.extension\.js$/.test(k) && /file-browser-plus/.test(k))].exports;
        const V = m._vscode;
        let answers = [], asked = [];
        V.window.showQuickPick = async (items, o) => { asked.push({ items, o }); const a = answers.shift(); return a === undefined ? undefined : items.find((i) => a.test(i.label ?? i)); };
        V.window.showInputBox = async (o) => { asked.push(o); const a = answers.shift(); return a === 'default' ? o.value : a; };
        const errs = []; V.window.showErrorMessage = async (t) => { errs.push(t); }; V.window.showInformationMessage = async (t) => { errs.push(t); };
        const cfg = vscode.workspace.getConfiguration('file-browser-plus');
        const open = async (dir = base) => {
            if (m.active.value) m.active.value.dispose();
            await vscode.commands.executeCommand('file-browser-plus.open'); await sleep(50);
            const b = m.active.value; b.current.ignoreFocusOut = true;
            await b.stepIntoFolder(b.path.constructor.fromFilePath(dir)); await until(() => !b.updating); await sleep(150); return b;
        };
        const act = (b) => b.current.activeItems[0];
        const item = (b, re) => b.items.find((i) => re.test(i.label));
        const actionsOf = async (b, n) => { b.current.activeItems = [b.items.find((i) => i.name === n)]; await sleep(60); await b.actions(); };
        const xfer = async (name, dir, how, ans) => {
            const b = await open(); await actionsOf(b, name); await until(() => !b.updating && item(b, how)); await b.runAction(item(b, how)); await sleep(80);
            answers = ans; asked = []; errs.length = 0;
            if (dir) await b.stepIntoFolder(b.path.constructor.fromFilePath(path.isAbsolute(dir) ? dir : path.join(base, dir)));
            await until(() => !b.updating && item(b, /here$/)); await sleep(80); await b.runAction(item(b, /here$/)); await sleep(150); return b;
        };
        // search
        let b = await open(); b.current.value = 'needle'; await sleep(300);
        await vscode.commands.executeCommand('file-browser-plus.searchSubfolders'); await until(() => !b.walking && !b.updating); await sleep(400);
        ck('search keeps text', b.current.value === 'needle', b.current.value);
        ck('search finds nested, excludes node_modules', b.items.some((i) => i.name === 'deep/x/y/needle.txt') && !b.items.some((i) => /node_modules/.test(i.name)), b.items.length);
        ck('search selects best', act(b)?.name === 'deep/x/y/needle.txt', act(b)?.name);
        ck('search title', /subfolders/.test(b.current.title) && !b.current.busy, b.current.title);
        b.current.value = 'x/y/'; await sleep(300); ck('slash does not jump in search', same(b.path.fsPath, base) && b.searching, b.path.fsPath);
        b.current.value = 'needle'; await sleep(300);
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'); await until(() => vscode.window.activeTextEditor);
        ck('Enter opens found file', same(vscode.window.activeTextEditor?.document.uri.fsPath || '', path.join(base, 'deep/x/y/needle.txt')));
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        b = await open(); await b.toggleSearch(); await sleep(400); await b.toggleSearch(); await sleep(200); ck('toggle back', !b.searching && b.items.some((i) => i.name === 'a.txt') && !b.items.some((i) => /\//.test(i.name)));
        await b.toggleSearch(); await sleep(300); b.current.activeItems = [b.items.find((i) => i.name === 'deep/x')]; await sleep(60); await b.stepIn(); await sleep(250);
        ck('step into found folder', same(b.path.fsPath, path.join(base, 'deep/x')) && !b.searching, b.path.fsPath);
        b = await open(); await b.toggleSearch(); await sleep(300); await actionsOf(b, 'deep/x/y/needle.txt'); ck('actions of found file', !!item(b, /Open this file$/)); await b.stepOut(); await sleep(200);
        ck('back from actions: its folder', same(b.path.fsPath, path.join(base, 'deep/x/y')), b.path.fsPath);
        await cfg.update('searchMaxItems', 5, 1); b = await open(); await b.toggleSearch(); await sleep(400); ck('max items', b.items.length === 5 && /only the first 5/.test(b.current.title), [b.items.length, b.current.title]); await cfg.update('searchMaxItems', undefined, 1);
        // copy
        b = await xfer('a.txt', 'many', /Copy this file/, []); ck('copy', rd('many/a.txt') === 'a.txt' && has('a.txt') && !b.transfer && act(b)?.name === 'a.txt', [errs, has('many/a.txt'), b.transfer, act(b)?.name, b.updating, b.path.fsPath]); await sleep(1500); log.push('  later: ' + act(b)?.name);
        b = await xfer('a.txt', 'dst', /Copy this file/, [/Cancel/]); ck('conflict has 3 choices, cancel keeps', asked[0].items.length === 3 && rd('dst/a.txt') === 'old' && !!b.transfer, asked[0]?.items);
        b = await xfer('a.txt', 'dst', /Copy this file/, [/another name/, 'default']); ck('another name', rd('dst/a_copy.txt') === 'a.txt' && rd('dst/a.txt') === 'old', errs);
        const v = asked[1].validateInput; ck('name check', !!(await v('keep.txt')) && !!(await v('x/y')) && !!(await v('..')) && !(await v('new.txt')));
        b = await xfer('a.txt', 'dst', /Copy this file/, [/Overwrite/]); ck('overwrite file', rd('dst/a.txt') === 'a.txt' && !fs.readdirSync(path.join(base, 'dst')).some((n) => /backup/.test(n)), errs);
        b = await xfer('a.txt', '', /Copy this file/, [/another name/, 'default']); ck('duplicate in same folder, no overwrite offered', asked[0].items.length === 2 && rd('a_copy.txt') === 'a.txt', asked[0]?.items);
        b = await xfer('dir', 'dst', /Copy this folder/, [/Overwrite/]); ck('overwrite folder', has('dst/dir/sub/two.txt') && !has('dst/dir/other.txt') && has('dir/one.txt'), errs);
        b = await xfer('dir', 'dir/sub', /Copy this folder/, []); ck('folder into itself refused', /into itself/.test(errs[0] || '') && !has('dir/sub/dir'), errs);
        b = await xfer('dir', 'dir', /Move this folder/, []); ck('move into itself refused', /into itself/.test(errs[0] || ''), errs);
        // target contains source
        w('nest/nest/in.txt'); b = await open(path.join(base, 'nest')); await actionsOf(b, 'nest'); await b.runAction(item(b, /Move this folder/)); asked = []; answers = [/Cancel/]; await b.stepIntoFolder(b.path.constructor.fromFilePath(base)); await sleep(100); await b.runAction(item(b, /here$/));
        ck('no overwrite of own parent', asked[0]?.items.length === 2 && has('nest/nest/in.txt'), asked[0]?.items);
        // move
        w('mv.txt'); b = await xfer('mv.txt', 'many', /Move this file/, []); ck('move', has('many/mv.txt') && !has('mv.txt'), errs);
        w('mv2.txt'); b = await xfer('mv2.txt', '', /Move this file/, []); ck('move to same folder', /already in/.test(errs[0] || '') && has('mv2.txt'), errs);
        // failing copy restores
        w('fail.txt', 'new'); w('dst/fail.txt', 'precious');
        const realCopy = fs.promises.copyFile;
        fs.promises.copyFile = async (a, d) => { fs.writeFileSync(d, 'half'); throw new Error('disk full'); };
        b = await xfer('fail.txt', 'dst', /Copy this file/, [/Overwrite/]); fs.promises.copyFile = realCopy;
        ck('failed overwrite restores', rd('dst/fail.txt') === 'precious' && rd('fail.txt') === 'new' && /disk full/.test(errs[0] || ''), [rd('dst/fail.txt'), errs]);
        // simulated other disk
        const realRename = fs.promises.rename; const exdev = async (a, d) => { if (/xd$/.test(a)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' }); return realRename(a, d); };
        w('xd/p/q.txt', 'Q'); w('xd/r.txt', 'R'); fs.promises.rename = exdev; const realLstat = fs.promises.lstat; fs.promises.lstat = async (p, ...o) => { const st = await realLstat(p, ...o); if (/xd$/.test(p)) st.dev += 1; return st; };
        fs.promises.copyFile = async (a, d, f) => { if (/r\.txt$/.test(a)) throw new Error('disk full'); return realCopy(a, d, f); };
        b = await xfer('xd', 'many', /Move this folder/, []); fs.promises.copyFile = realCopy;
        ck('failed move keeps original, removes partial', rd('xd/p/q.txt') === 'Q' && rd('xd/r.txt') === 'R' && !has('many/xd'), errs);
        b = await xfer('xd', 'many', /Move this folder/, []); fs.promises.rename = realRename; fs.promises.lstat = realLstat;
        ck('move by copy', rd('many/xd/p/q.txt') === 'Q' && rd('many/xd/r.txt') === 'R' && !has('xd'), errs);
        // transfer ui
        b = await open(); await actionsOf(b, 'a.txt'); await b.runAction(item(b, /Copy this file/)); await sleep(80);
        ck('transfer title', /^Copy "a.txt" to: /.test(b.current.title), b.current.title); errs.length = 0; b.current.activeItems = [b.items.find((i) => i.name === 'a.txt')]; await sleep(60); b.onDidAccept(); await sleep(80); ck('file during transfer not opened', !b.disposed && /Go to a folder/.test(errs[0] || ''));
        await b.runAction(item(b, /Cancel/)); await sleep(80); ck('transfer cancel', !b.transfer && !item(b, /here$/));
        // places
        b = await open(); await actionsOf(b, 'deep'); answers = ['dd']; await b.runAction(item(b, /Bookmark this/)); await sleep(200);
        await actionsOf(b, 'a.txt'); answers = ['ff']; await b.runAction(item(b, /Bookmark this/)); await sleep(200);
        const g = vscode.workspace.getConfiguration('file-browser-plus').inspect('places').globalValue; ck('places saved', g && same(g.dd, path.join(base, 'deep')) && same(g.ff, path.join(base, 'a.txt')) && !('@' in g), g);
        b = await open(path.join(base, 'many')); b.current.value = 'dd/'; await sleep(400); ck('go to folder place', same(b.path.fsPath, path.join(base, 'deep')), b.path.fsPath);
        b = await open(path.join(base, 'many')); b.current.value = 'dd/x/'; await sleep(400); ck('below a place', same(b.path.fsPath, path.join(base, 'deep/x')), b.path.fsPath);
        b.current.value = '@/'; await sleep(400); ck('@ workspace', same(b.path.fsPath, vscode.workspace.workspaceFolders[0].uri.fsPath), b.path.fsPath);
        b = await open(path.join(base, 'many')); b.current.value = 'ff'; await sleep(400); ck('file place suggested', /bookmark/.test(act(b)?.label || ''), act(b)?.label);
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'); await until(() => vscode.window.activeTextEditor); ck('file place opens', same(vscode.window.activeTextEditor?.document.uri.fsPath || '', path.join(base, 'a.txt')));
        await vscode.commands.executeCommand('workbench.action.closeAllEditors'); await sleep(100);
        b.dispose(); { const real = V.window.createQuickPick; let q; V.window.createQuickPick = (...x) => (q = real.apply(V.window, x)); vscode.commands.executeCommand('file-browser-plus.goToPlace'); await sleep(500); V.window.createQuickPick = real; q.activeItems = [q.items.find((i) => i.name === 'ff')]; await sleep(200); vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'); } await until(() => vscode.window.activeTextEditor); ck('go to place without browser', same(vscode.window.activeTextEditor?.document.uri.fsPath || '', path.join(base, 'a.txt')));
        await vscode.commands.executeCommand('workbench.action.closeAllEditors'); await cfg.update('places', undefined, 1);
        if (!win) {
            const { execSync } = require('child_process'); const sh = (c) => execSync(c, { cwd: base }).toString().trim();
            b = await open(); await sleep(300); const me = sh('id -un') + ' ' + sh('id -gn'); const row = (n) => b.items.find((i) => i.name === n)?.description || '';
            ck('owner and mode shown', row('a.txt').replace(/\s+/g, ' ').includes(me) && /^\s*-rw/.test(row('a.txt')), row('a.txt')); log.push('row: ' + row('a.txt'));
            b = await open('/etc'); await sleep(300); const [group, secret, owner] = mac ? ['wheel', 'sudoers', /root\s+wheel/] : ['root', 'shadow', /shadow/]; ck('root files', new RegExp('root\\s+' + group).test(row('passwd')) && owner.test(row(secret)), [row('passwd'), row(secret)]);
            // chmod via UI
            b = await open(); await actionsOf(b, 'a.txt'); ck('mode in action', /now -rw/.test(item(b, /Change perm/).label)); answers = ['u+x']; await b.runAction(item(b, /Change perm/)); ck('chmod u+x', (fs.statSync(path.join(base, 'a.txt')).mode & 0o100) !== 0, errs);
            fs.symlinkSync('a.txt', path.join(base, 'ln')); b = await open(); ck('link target shown', /→ a.txt/.test(row('ln')), row('ln')); await actionsOf(b, 'ln'); answers = ['640']; await b.runAction(item(b, /Change perm/)); ck('chmod through link', (fs.statSync(path.join(base, 'a.txt')).mode & 0o777) === 0o640, errs);
            b = await open(); await actionsOf(b, 'dir'); answers = [/chmod -R/, 'go-rwx', /Change the/]; asked = []; await b.runAction(item(b, /Change perm/)); ck('chmod -R', (fs.statSync(path.join(base, 'dir/sub/two.txt')).mode & 0o77) === 0, errs); ck('x warning', asked[1].validateInput('644')?.severity === 2 && asked[1].validateInput('a+X') === undefined && typeof asked[1].validateInput('zz') === 'string');
            b = await open(); await actionsOf(b, 'dir'); answers = [/Only the folder/, '711']; await b.runAction(item(b, /Change perm/)); ck('only folder', (fs.statSync(path.join(base, 'dir')).mode & 0o777) === 0o711 && (fs.statSync(path.join(base, 'dir/sub')).mode & 0o77) === 0);
            // other disk
            let disk; if (mac) { disk = sh('hdiutil attach -nomount ram://40960'); sh(`diskutil erasevolume HFS+ fbp4disk ${disk}`); }
            const shm = fs.mkdtempSync(mac ? '/Volumes/fbp4disk/fbp4-' : '/dev/shm/fbp4-'); w('xdev/s/f.txt'); fs.chmodSync(path.join(base, 'xdev/s/f.txt'), 0o750); fs.symlinkSync('f.txt', path.join(base, 'xdev/s/l'));
            b = await xfer('xdev', shm, /Move this folder/, []); ck('move to other disk', fs.existsSync(shm + '/xdev/s/f.txt') && !has('xdev') && (fs.statSync(shm + '/xdev/s/f.txt').mode & 0o777) === 0o750 && fs.lstatSync(shm + '/xdev/s/l').isSymbolicLink(), errs);
            fs.rmSync(shm, { recursive: true }); if (mac) sh(`hdiutil detach -force ${disk}`);
            w('lk/big/data'); fs.symlinkSync('big', path.join(base, 'lk/l')); fs.symlinkSync('nowhere', path.join(base, 'lk/broken')); fs.chmodSync(path.join(base, 'lk/big'), 0o555);
            b = await xfer('lk', 'many', /Copy this folder/, []); ck('links copied as links, read-only folder', fs.readlinkSync(path.join(base, 'many/lk/l')) === 'big' && fs.readlinkSync(path.join(base, 'many/lk/broken')) === 'nowhere' && (fs.statSync(path.join(base, 'many/lk/big')).mode & 0o777) === 0o555 && has('many/lk/big/data'), errs);
            fs.chmodSync(path.join(base, 'lk/big'), 0o755); fs.chmodSync(path.join(base, 'many/lk/big'), 0o755);
            // via a linked folder
            fs.symlinkSync('dir', path.join(base, 'dirlink')); b = await xfer('dir', 'dirlink', /Copy this folder/, []); ck('into itself through a link refused', /into itself/.test(errs[0] || ''), errs);
        }
        if (m.active.value) m.active.value.dispose();
    } catch (e) { bad++; log.push('EXC ' + e.stack); }
    fs.writeFileSync(process.env.FBP_OUT, log.join('\n') + '\nbad ' + bad + '\n');
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { fs.appendFileSync(process.env.FBP_OUT, 'left: ' + e.code + ' ' + fs.readdirSync(base, { recursive: true }).join(', ') + '\n'); await new Promise((r) => setTimeout(r, 1500)); fs.rmSync(base, { recursive: true, force: true }); return; }
    fs.writeFileSync(process.env.FBP_OUT, log.join('\n') + '\nbad ' + bad + '\n');
};
