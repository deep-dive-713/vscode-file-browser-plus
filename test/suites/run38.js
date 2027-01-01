// Where the list starts when it is opened again, for each choice of `startIn`.
const vscode = require('vscode'), fs = require('fs'), path = require('path'), os = require('os');
exports.run = async () => {
    const log = [];
    const pause = (ms) => new Promise((r) => setTimeout(r, ms * (process.env.FBP_SLOW || 1)));
    /* until the window has caught up too */
    const sleep = async (ms) => { await pause(ms); await vscode.commands.executeCommand('setContext', 'fbpTest', 1); };
    const ck = (n, c, x) => log.push((c ? 'ok ' : 'NG ') + n + (c ? '' : ' ' + JSON.stringify(x)));
    const until = async (g, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await g()) return true; await sleep(40); } return false; };
    const base = vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fbp38-')))).fsPath;
    const f = (...a) => path.join(base, ...a);
    const w = (p, c = '') => { fs.mkdirSync(path.dirname(f(p)), { recursive: true }); fs.writeFileSync(f(p), c); };
    try {
        const list = await (await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();
        const ws = new WebSocket(list.find((t) => t.type === 'page' && /workbench/.test(t.url)).webSocketDebuggerUrl);
        await new Promise((r) => (ws.onopen = r));
        let id = 0; const wt = new Map();
        ws.onmessage = (e) => { const m = JSON.parse(e.data); wt.get(m.id)?.(m.result); };
        const send = (method, params) => new Promise((r) => { wt.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
        const escape = async () => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await until(() => !m.active.value); await sleep(300); };
        w('edit/in-editor.txt', 'x'); w('far/a.txt', 'a'); w('far/b.txt', 'b'); w('far/sub/deep.ts', 'one\nthe needle\n'); w('gone/c.txt', 'c');
        await vscode.extensions.getExtension('deep-dive-713.file-browser-plus').activate();
        const m = require.cache[Object.keys(require.cache).find((k) => /out.extension\.js$/.test(k) && /file-browser-plus/.test(k))].exports;
        const setting = (v) => vscode.workspace.getConfiguration('file-browser-plus').update('startIn', v, vscode.ConfigurationTarget.Global).then(() => sleep(300));
        const edit = () => vscode.window.showTextDocument(vscode.Uri.file(f('edit/in-editor.txt')), { preview: false }).then(() => sleep(400));
        const ready = (b) => until(() => !b.updating && !b.walking && !b.current.busy).then(() => sleep(400));
        const open = async () => { await vscode.commands.executeCommand('file-browser-plus.open'); await until(() => m.active.value); const b = m.active.value; await ready(b); return b; };
        const go = async (b, p) => { await b.stepIntoFolder(b.path.constructor.fromFilePath(f(p))); await ready(b); };
        const at = (b, p) => b.path.fsPath.toLowerCase() === f(p).toLowerCase();
        const act = (b) => b.current.activeItems[0]?.name;
        const state = (b) => [b.path.fsPath, b.search, b.current.value, act(b)];

        // The default.
        await edit();
        let b = await open();
        ck('the first time: in the folder of the editor, on its file', at(b, 'edit') && act(b) === 'in-editor.txt', state(b));
        await go(b, 'far'); b.current.activeItems = [b.items.find((i) => i.name === 'b.txt')]; await sleep(300); await escape();
        ck('Esc closes it', !m.active.value && vscode.window.activeTextEditor?.document.fileName.endsWith('in-editor.txt'));
        b = await open();
        ck('again: where it was closed, on the same item', at(b, 'far') && act(b) === 'b.txt', state(b));
        await b.toggleSearch(); await ready(b); b.current.value = 'deep'; await sleep(500); await escape();
        b = await open();
        ck('closed while searching: the same folder, without the search', at(b, 'far') && !b.search && b.current.value === '', state(b));
        await b.stepIntoFolder(b.path.append('sub')); await ready(b); b.current.activeItems = [b.items.find((i) => i.name === 'deep.ts')]; await sleep(300); await b.actions(); await ready(b); await escape();
        b = await open();
        ck('closed in the actions: the folder of the item', at(b, 'far/sub') && !b.inActions, state(b));
        await go(b, 'far'); b.current.activeItems = [b.items.find((i) => i.name === 'a.txt')]; await sleep(300); b.onDidAccept(); await until(() => vscode.window.activeTextEditor?.document.fileName.endsWith('a.txt')); await sleep(400); await edit();
        b = await open();
        ck('after opening a file: where that was', at(b, 'far') && act(b) === 'a.txt', state(b));
        await go(b, 'gone'); await escape(); fs.rmSync(f('gone'), { recursive: true });
        b = await open();
        ck('the folder is gone: in the folder of the editor', at(b, 'edit'), state(b));

        // With the last search.
        await setting('lastSearch'); await go(b, 'far'); await b.toggleSearch(); await ready(b); b.current.value = 'deep'; await sleep(500); await escape();
        b = await open();
        ck('lastSearch: the search for names is back', at(b, 'far') && b.search === 'names' && b.current.value === 'deep' && act(b) === 'sub/deep.ts', state(b));
        b.current.value = ''; await sleep(300); await b.toggleContents(); await ready(b); b.current.value = 'the needle'; await until(() => b.current.items.length > 0); await sleep(300); await escape();
        b = await open(); await until(() => b.current.items.length > 0);
        ck('  and the search in files, with what it found', at(b, 'far') && b.search === 'contents' && b.current.value === 'the needle' && /deep\.ts:2/.test(b.current.items[0]?.label), [state(b), b.current.items.map((i) => i.label)]);
        await b.toggleContents(); await ready(b); b.current.value = 'a'; await sleep(400); await escape();
        b = await open();
        ck('  closed without a search: nothing typed', at(b, 'far') && !b.search && b.current.value === '', state(b));
        await escape();

        // As in the original.
        await setting('currentFile'); await edit();
        b = await open();
        ck('currentFile: in the folder of the editor', at(b, 'edit') && act(b) === 'in-editor.txt', state(b));
        await escape();

        // Saving a new file is another task.
        await setting(undefined); b = await open(); await go(b, 'far'); await escape();
        const fresh = await vscode.workspace.openTextDocument({ content: 'new' }); await vscode.window.showTextDocument(fresh); await sleep(400);
        await vscode.commands.executeCommand('file-browser-plus.saveNewFile'); await until(() => m.active.value?.saving); b = m.active.value; await ready(b); await go(b, 'edit'); await escape();
        b = await open();
        ck('choosing where to save does not count', at(b, 'far') && !b.saving, state(b));

        // Pressed twice at once.
        await escape(); await Promise.all([1, 2].map(() => vscode.commands.executeCommand('file-browser-plus.open'))); await until(() => m.active.value); b = m.active.value; await ready(b);
        ck('opened twice at once: one list, which closes', at(b, 'far') && (await escape(), !m.active.value), state(b));
        ws.close();
    } catch (e) { log.push('EXC ' + e.stack); }
    fs.rmSync(base, { recursive: true, force: true });
    fs.writeFileSync(process.env.FBP_OUT, log.join('\n') + '\n');
};
