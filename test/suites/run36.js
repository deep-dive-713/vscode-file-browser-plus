// The Japanese texts: of the commands and settings, of the list, and those put together from parts.
// The size of a folder in the list, with what is shown after the other details.
const sizeOf = (i) => (i?.folderSize ? `${i.folderSize.size} ${i.folderSize.note}`.trim() : '');
const vscode = require('vscode'), fs = require('fs'), path = require('path'), os = require('os');
exports.run = async () => {
    const log = [];
    const pause = (ms) => new Promise((r) => setTimeout(r, ms * (process.env.FBP_SLOW || 1)));
    // Until the window has caught up too: it reports the selected item late.
    const sleep = async (ms) => { await pause(ms); await vscode.commands.executeCommand('setContext', 'fbpTest', 1); };
    const until = async (f, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(40); } return false; };
    const ck = (n, c, x) => log.push((c ? 'ok ' : 'NG ') + n + (c ? '' : ' ' + JSON.stringify(x)));
    const base = vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fbp36-')))).fsPath;
    const f = (...a) => path.join(base, ...a);
    try {
        const list = await (await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();
        const ws = new WebSocket(list.find((t) => t.type === 'page' && /workbench/.test(t.url)).webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r);
        let id = 0; const waiting = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
        const send = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
        const dom = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
        const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r?.data) fs.writeFileSync(process.env.FBP_OUT + '.' + n + '.png', Buffer.from(r.data, 'base64')); };
        const rows = () => dom(`[...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.innerText.replace(/\\s+/g, ' ').trim())`);

        fs.mkdirSync(f('d')); fs.mkdirSync(f('to')); fs.writeFileSync(f('d/x.txt'), 'x'.repeat(2048)); fs.writeFileSync(f('a.txt'), 'needle'); fs.writeFileSync(f('b.txt'), 'b');
        const ext = vscode.extensions.getExtension('deep-dive-713.file-browser-plus'); await ext.activate();
        const m = require.cache[Object.keys(require.cache).find((k) => /out.extension\.js$/.test(k) && /file-browser-plus/.test(k))].exports, V = m._vscode;
        ck('VS Code is in Japanese', vscode.env.language === 'ja', vscode.env.language);

        const { commands, configuration } = ext.packageJSON.contributes;
        // VS Code can give a title together with the original.
        const titles = commands.map(({ title }) => title.value ?? title);
        ck('command titles', titles.includes('File Browser Plus: 開く') && titles.every((t) => !t.includes('%')), titles);
        const abouts = Object.values(configuration.properties).map((p) => p.markdownDescription);
        ck('settings', abouts.every((t) => /[ぁ-ん]/.test(t)), abouts.filter((t) => !/[ぁ-ん]/.test(t)));

        await vscode.commands.executeCommand('file-browser-plus.open'); await until(() => m.active.value);
        const b = m.active.value; b.current.ignoreFocusOut = true;
        const settle = async () => { await until(() => !b.updating && !b.walking && !b.current.busy); await sleep(500); };
        const go = async (p) => { await b.stepIntoFolder(b.path.constructor.fromFilePath(p)); await settle(); };
        const sel = async (n) => { b.current.activeItems = [b.items.find((i) => i.name === n)]; await sleep(250); };
        const labels = () => b.items.map((i) => i.label.replace(/^\$\([^)]*\) /, '').trimEnd());
        await go(base);
        let r = await rows(); ck('list', /^\. ?このフォルダー$/.test(r[0]) && /^\.\. ?親フォルダー$/.test(r[1]), r); await shot('list');
        ck('hint', /キーの一覧/.test(b.current.prompt ?? b.current.placeholder), [b.current.prompt, b.current.placeholder]);
        ck('buttons', b.current.buttons.every((x) => /[ぁ-んァ-ヶ一-龠]/.test(x.tooltip)), b.current.buttons.map((x) => x.tooltip));

        vscode.commands.executeCommand('file-browser-plus.showKeys'); await sleep(900); r = await rows();
        ck('keys', r[0] === 'Ctrl + F 下のフォルダーも検索 search', r);
        const cols = await dom(`[...document.querySelectorAll('.quick-input-list .monaco-list-row .label-description')].map(d => { const t = document.createTreeWalker(d, 4).nextNode(), g = document.createRange(), i = t.data.search(/\\S/); g.setStart(t, i); g.setEnd(t, i + 1); return g.getBoundingClientRect().left; })`);
        ck('keys aligned', Math.max(...cols) - Math.min(...cols) < 2, cols); await shot('keys');
        await vscode.commands.executeCommand('file-browser-plus.closeKeys'); await sleep(600);

        await sel('d'); await b.actions(); await settle();
        ck('actions', labels()[0] === 'このフォルダーを開く' && labels().every((t) => /[ぁ-んァ-ヶ一-龠]/.test(t)), labels()); await shot('actions');
        ck('a keyword for each action', b.items.every((i) => i.description), b.items.filter((i) => !i.description).map((i) => i.label));
        const edges = await dom(`[...document.querySelectorAll('.quick-input-list .monaco-list-row .label-description')].map(d => { const t = document.createTreeWalker(d, 4).nextNode(), g = document.createRange(), i = t.data.search(/\\S/); g.setStart(t, i); g.setEnd(t, i + 1); return g.getBoundingClientRect().left; })`);
        const aligned = edges.length > 5 && Math.max(...edges) - Math.min(...edges) < 2;
        // Where it is off: each character of the labels as drawn and as measured, in pixels.
        const drawn = aligned ? [] : await dom(`[...document.querySelectorAll('.quick-input-list .monaco-list-row .label-name')].map(d => { const w = document.createTreeWalker(d, 4), chars = []; for (let t; (t = w.nextNode()); ) [...t.data].forEach((c, i) => { const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + 1); chars.push([c, +g.getBoundingClientRect().width.toFixed(2)]); }); return chars; })`);
        const measured = require.cache[Object.keys(require.cache).find((k) => /out.columns\.js$/.test(k) && /file-browser-plus/.test(k))].exports._measured();
        const px = (n) => n === undefined ? n : +(n * 0.013).toFixed(2);
        const compared = drawn.map((chars) => chars.map(([c, w], i) => [c, w, px(measured?.chars.get(c.codePointAt(0))), px(measured?.pairs.get(chars[i - 1]?.[0] + c))].join(' ')).join('|'));
        ck('keywords aligned', aligned, [edges, `${measured?.pairs.size} pairs`, ...compared.slice(0, 6)]);
        // Typed as the user does.
        const type = async (text) => { b.current.value = ''; await sleep(200); await send('Input.insertText', { text }); await sleep(600); return rows(); };
        r = await type('move'); ck('found by the keyword', r.length === 1 && r[0] === 'このフォルダーを移動… move', r);
        r = await type('MOVE'); ck('in capitals', r.length === 1 && /移動/.test(r[0]), r); await shot('keyword');
        r = await type('path'); ck('found by a part', r.length > 0 && r.every((t) => /パスをコピー copy .*path$/.test(t)), r);
        r = await type('移動'); ck('found by the Japanese text', r.length === 1 && /移動/.test(r[0]), r);
        r = await type('copy'); ck('the shortest first', r.length > 1 && r[0] === 'このフォルダーをコピー… copy', r);
        for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await until(() => b.choosing); await settle(); ck('Enter runs it', b.choosing?.kind === 'copy', b.choosing);
        ck('details of files are not searched', !b.current.matchOnDescription);
        await b.runAction(b.items.find((i) => /キャンセル/.test(i.label))); await settle(); await go(base);
        await sel('d'); await b.actions(); await settle();
        await b.stepOut(); await settle();
        await sel('d'); await b.calculateSelectedSize(); await sleep(400);
        ck('folder size', sizeOf(b.items.find((i) => i.name === 'd')) === 'Σ 2.0K (1 ファイル)', sizeOf(b.items.find((i) => i.name === 'd')));

        await b.toggleContents(); b.current.value = 'needle'; await sleep(900); await settle();
        ck('text in files', b.current.title === `ファイルの中を検索: ${base} 以下` && b.current.items.length === 1, [b.current.title, b.current.items.length]);
        b.current.value = 'zzqqxx'; await sleep(900); await settle(); ck('not found', / 以下 \(見つかりません\)$/.test(b.current.title), b.current.title);
        await b.toggleContents(); await settle();

        // The choices are found by their texts, so these must work in any language.
        const asked = []; let answers = [];
        V.window.showQuickPick = async (items, o) => { asked.push({ items: items.map((i) => (i.label ?? i).trimEnd()), keywords: items.map((i) => i.description), o }); const a = answers.shift(); return a && items.find((i) => a.test(i.label ?? i)); };
        await sel('a.txt'); b.toggleMark(); await sleep(300); await sel('b.txt'); b.toggleMark(); await sleep(300);
        answers = [/コピー/]; await b.actions(); await settle();
        ck('marked items', asked[0].o.title === '2 件に印' && asked[0].items[0] === '$(files) 2 件をコピー…' && asked[0].keywords.join() === 'copy,move,delete,size,unmark' && asked[0].o.matchOnDescription, asked[0]);
        ck('choosing', b.current.title === `2 件のコピー先: ${base}` && b.items[0].label === '$(check) 2 件をここにコピー', [b.current.title, b.items[0].label]);
        await go(f('to')); await b.runAction(b.items[0]); await settle();
        ck('copied', fs.existsSync(f('to/a.txt')) && fs.existsSync(f('to/b.txt')), fs.readdirSync(f('to')));
        await sel('a.txt'); await b.actions(); await settle(); asked.length = 0;
        ck('a keyword for each action on a file', b.items.every((i) => i.description), b.items.filter((i) => !i.description).map((i) => i.label));
        answers = [/ごみ箱に移動/, /完全に削除/];
        await b.runAction(b.items.find((i) => /このファイルを削除/.test(i.label))); await settle();
        ck('delete asks', asked[0].items.join() === '$(close) キャンセル,$(trash) ファイル "a.txt" をごみ箱に移動', asked);
        ck('deleted', !fs.existsSync(f('to/a.txt')) && fs.existsSync(f('to/b.txt')), fs.readdirSync(f('to')));
        const answer = m._perm.confirmChmod; answers = [/権限を変える/]; asked.length = 0;
        ck('chmod -R asks', await answer(f('d'), 'u+x') === true && asked[0].items[1] === '$(key) 2 件の権限を変える' && asked[0].o.placeHolder === '1 フォルダーと 1 ファイルです。元に戻せません。', asked);
        m.active.value?.dispose();
    } catch (e) { log.push('EXC ' + e.stack); }
    fs.writeFileSync(process.env.FBP_OUT, log.join('\n') + '\n');
    fs.rmSync(base, { recursive: true, force: true });
};
