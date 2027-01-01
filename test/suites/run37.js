// Creating a folder from the typed name, and previewing images.
const vscode = require('vscode'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');

/** A PNG file with a size that can be told from that of the others. */
function png(size) {
    const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = (data) => { let c = 0xffffffff; for (const byte of data) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
    const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([u32(data.length), body, u32(crc(body))]); };
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 160)]);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
        chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

exports.run = async () => {
    const log = [], ck = (n, c, x) => log.push((c ? 'ok ' : 'NG ') + n + (c ? '' : ' ' + JSON.stringify(x)));
    const pause = (ms) => new Promise((r) => setTimeout(r, ms * (process.env.FBP_SLOW || 1)));
    // Until the window has caught up too.
    const sleep = async (ms) => { await pause(ms); await vscode.commands.executeCommand('setContext', 'fbpTest', 1); };
    const until = async (g, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await g()) return true; await sleep(40); } return false; };
    const base = vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fbp37-')))).fsPath, f = (...a) => path.join(base, ...a);
    const isDir = (...a) => fs.statSync(f(...a), { throwIfNoEntry: false })?.isDirectory() === true;
    try {
        const list = await (await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();
        const ws = new WebSocket(list.find((t) => t.type === 'page' && /workbench/.test(t.url)).webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r);
        let id = 0; const wt = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); wt.get(m.id)?.(m.result); };
        const send = (method, params) => new Promise((r) => { wt.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
        const key = async (k, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); await sleep(500); };
        const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r?.data) fs.writeFileSync(process.env.FBP_OUT + '.' + n + '.png', Buffer.from(r.data, 'base64')); };

        await vscode.extensions.getExtension('deep-dive-713.file-browser-plus').activate();
        const m = require.cache[Object.keys(require.cache).find((k) => /out.extension\.js$/.test(k) && /file-browser-plus/.test(k))].exports, V = m._vscode;
        const errors = []; V.window.showErrorMessage = async (t) => { errors.push(t); };
        let b; const settle = async () => { await until(() => !b.updating); await sleep(400); };
        const open = async (dir = base) => {
            m.active.value?.dispose(); await sleep(200); await vscode.commands.executeCommand('file-browser-plus.open'); await until(() => m.active.value);
            b = m.active.value; b.current.ignoreFocusOut = true; await settle(); await b.stepIntoFolder(b.path.constructor.fromFilePath(dir)); await settle();
        };
        const act = () => b.current.activeItems[0], sel = async (n) => { b.current.activeItems = [b.items.find((i) => i.name === n)]; await sleep(100); };
        const type = async (v) => { b.current.value = v; await sleep(500); };
        const folderItem = () => b.current.items.find((i) => /new folder/.test(i.description ?? i.label)), newFolder = async () => { b.current.activeItems = [folderItem()]; await sleep(200); b.onDidAccept(); await sleep(300); await settle(); };

        // A new folder from the typed name.
        for (const n of ['a.txt', 'start.txt', 'notes.txt', 'docs/in.txt']) { fs.mkdirSync(path.dirname(f(n)), { recursive: true }); fs.writeFileSync(f(n), n); }
        await open(); ck('not offered before typing', !folderItem());
        await type('fresh'); ck('a new folder is offered', folderItem()?.label === '$(new-folder) fresh', b.current.items.map((i) => i.label));
        ck('the new file stays the first choice', /new file/.test(act()?.description), act()); await shot('new-folder');
        await key('ArrowDown', 'ArrowDown', 40); ck('the folder is next to it', act() === folderItem(), act()); await key('Enter', 'Enter', 13); await settle();
        ck('the folder is made', isDir('fresh') && !b.disposed, fs.readdirSync(base)); ck('and selected in the list', act()?.name === 'fresh' && b.path.fsPath === base && b.current.value === '', [act()?.name, b.path.fsPath, b.current.value]);
        await type('note'); ck('a matching file is still selected', act()?.name === 'notes.txt' && !!folderItem(), act());
        await type('docs'); ck('not offered for a name that exists', !folderItem());
        await type('a.txt:2'); ck('not offered for a line in a file', !folderItem());
        await type(f('docs', 'x', 'y')); await newFolder(); ck('a pasted path: made and selected', isDir('docs', 'x', 'y') && b.path.fsPath === f('docs', 'x') && act()?.name === 'y', [b.path.fsPath, act()?.name]);
        await type(f('docs')); await newFolder(); ck('a pasted path that exists is listed', b.path.fsPath === f('docs') && errors.length === 0, [b.path.fsPath, errors]);
        await open(); await type('docs2'); const before = errors.length, real = b.typedPath; b.typedPath = () => b.path.append('a.txt', 'sub'); await newFolder(); b.typedPath = real;
        ck('told when it fails', errors.length === before + 1 && /Failed to create folder "docs2": /.test(errors.at(-1)) && !b.disposed && b.current.value === 'docs2', [errors, b.current.value]);
        fs.mkdirSync(f('many')); for (let i = 0; i < 1100; i++) fs.writeFileSync(f('many', `f${i}.txt`), '');
        await open(f('many')); await type('fresh'); ck('many items: the new file is the first choice', act()?.typed && /new file/.test(act().label), act()); await newFolder(); ck('many items: made and selected', isDir('many', 'fresh') && act()?.name === 'fresh', act()?.name);
        await open(); await sel('a.txt'); await b.actions(); await settle(); await b.runAction(b.items.find((i) => /Copy this file to/.test(i.label))); await settle(); await type('fresh2'); ck('not offered while choosing a folder', !folderItem());

        // Images in the preview.
        fs.mkdirSync(f('pics')); [['1.png', 40], ['2.PNG', 50], ['3.png', 60]].forEach(([n, size]) => fs.writeFileSync(f('pics', n), png(size)));
        fs.writeFileSync(f('pics', '4.txt'), 'text'); fs.writeFileSync(f('pics', '5.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'); fs.writeFileSync(f('pics', '6.png'), 'no image');
        const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => path.basename(t.input?.uri?.fsPath ?? t.label))).sort().join();
        const active = () => { const t = vscode.window.tabGroups.activeTabGroup.activeTab; return t && path.basename(t.input?.uri?.fsPath ?? t.label); };
        const isImage = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom;
        const see = async (n) => { await sel(n); const ok = await until(() => active() === n); await sleep(400); return ok; };
        for (const on of [false, true]) {
            const T = `[enablePreview ${on}] `; await vscode.workspace.getConfiguration().update('workbench.editor.enablePreview', on, true); await sleep(300);
            const start = async (first) => {
                m.active.value?.dispose(); await sleep(200); await vscode.commands.executeCommand('workbench.action.closeAllEditors'); await first(); await sleep(500); await open(f('pics'));
                if (!/Preview.on/.test(b.current.prompt ?? b.current.placeholder)) await b.togglePreview(); await sleep(400);
            };
            const text = () => vscode.window.showTextDocument(vscode.Uri.file(f('start.txt')), { preview: false });
            await start(text); ck(T + 'an image is shown', await see('1.png') && isImage() && tabs() === '1.png,start.txt' && !b.disposed, [active(), tabs(), b.disposed]); await shot('image-' + on);
            ck(T + 'the next image instead of it', await see('2.PNG') && isImage() && tabs() === '2.PNG,start.txt' && !b.disposed, [active(), tabs(), b.disposed]);
            await key('ArrowDown', 'ArrowDown', 40); await until(() => active() === '3.png'); await sleep(300); ck(T + 'the keys still go to the list', act()?.name === '3.png' && tabs() === '3.png,start.txt' && !b.disposed, [act()?.name, tabs()]);
            ck(T + 'then a text file', await see('4.txt') && !isImage() && tabs() === '4.txt,start.txt' && !b.disposed, [active(), tabs()]);
            ck(T + 'an SVG file', await see('5.svg') && tabs() === '5.svg,start.txt' && !b.disposed, [active(), tabs()]);
            ck(T + 'a broken image keeps the list open', await see('6.png') && !b.disposed, [active(), tabs()]);
            await see('1.png'); await key('Escape', 'Escape', 27); await until(() => active() === 'start.txt'); await sleep(400); ck(T + 'Esc: tabs as before', b.disposed && tabs() === 'start.txt' && active() === 'start.txt', [tabs(), active()]);
            await start(text); await see('1.png'); await see('2.PNG'); b.onDidAccept(); await sleep(1000); ck(T + 'Enter keeps the image', tabs() === '2.PNG,start.txt' && active() === '2.PNG', [tabs(), active()]);
            await start(text); await see('1.png'); await b.togglePreview(); await sleep(500); ck(T + 'preview off: tabs as before', tabs() === 'start.txt' && active() === 'start.txt' && !b.disposed, [tabs(), active(), b.disposed]);
            await start(() => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(f('pics', '3.png')), { preview: true })); await see('4.txt'); await key('Escape', 'Escape', 27); await until(() => active() === '3.png'); await sleep(400);
            ck(T + 'Esc: back to the image that was open', tabs() === '3.png' && active() === '3.png' && isImage(), [tabs(), active()]);
        }
        m.active.value?.dispose(); await sleep(300);
    } catch (e) { log.push('EXC ' + e.stack); }
    fs.writeFileSync(process.env.FBP_OUT, log.join('\n') + '\n'); fs.rmSync(base, { recursive: true, force: true });
};
