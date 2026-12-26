const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
const mac=process.platform==='darwin';
exports.run=async()=>{const log=[];const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp25-')))).fsPath;const f=(...a)=>path.join(base,...a);
const w=(p,c='')=>{fs.mkdirSync(path.dirname(f(p)),{recursive:true});fs.writeFileSync(f(p),c)};
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));const until=async(g,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await g())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const wt=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wt.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{wt.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const key=async(k,code,vk,modifiers=2)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:vk,modifiers});await sleep(500)};
w('.gitignore','dist/\n*.log\n');w('README.md','top needle here\n');w('src/lib/util.ts','export const x = 1;\n// needle in ts\n');w('src/lib/index.ts','');w('src/app/index.ts','');w('src/app/main.ts','a\nb\n  const café = "Needle";\n');
w('a/b/c/deep.ts','one\ntwo\nthe needle is here\n');w('a/b/c/index.ts','');w('.config/hidden.ts','needle hidden\n');w('run.log','needle log\n');w('node_modules/pkg/index.js','needle nm\n');
for(let i=0;i<300;i++)w(`dist/out_${i}.js`,'needle dist\n');w('bin.dat',Buffer.from([0,1,2,110,101,101,100,108,101]));fs.mkdirSync(f('emptydir'));
const ext=vscode.extensions.getExtension('deep-dive-713.file-browser-plus');await ext.activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;
const open=async(d=base)=>{m.active.value?.dispose();await sleep(150);await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await b.stepIntoFolder(b.path.constructor.fromFilePath(d));await until(()=>!b.updating);await sleep(200);return b};
const names=b=>b.current.items.map(i=>i.name);const done=async b=>{await until(()=>!b.updating&&!b.walking&&!b.current.busy,8000);await sleep(200)};
const typed=async(b,v,ms=400)=>{b.current.value=v;await sleep(ms)};
// names, with ripgrep
let b=await open();await key('f','KeyF',70);await done(b);let n=names(b);
ck('search on',b.search==='names'&&/and subfolders/.test(b.current.title),b.current.title);
ck('deep file found',n.includes('a/b/c/deep.ts'),n);ck('folders on the way listed',n.includes('a/b/c')&&n.includes('src/lib'),n.filter(x=>!/\./.test(x)));
ck('.gitignore respected',!n.some(x=>x.startsWith('dist'))&&!n.includes('run.log'),n.filter(x=>/dist|log/.test(x)));ck('excluded names left out',!n.some(x=>/node_modules/.test(x)));ck('dotfiles listed',n.includes('.config/hidden.ts'));
ck('nearest first',n.indexOf('README.md')<n.indexOf('src/lib/util.ts')&&n.indexOf('src/lib/util.ts')<n.indexOf('a/b/c/deep.ts'),n.slice(0,12));
await typed(b,'*.ts');n=names(b);ck('pattern *.ts',n.length===7&&n.every(x=>x.endsWith('.ts'))&&b.current.items.every(i=>i.alwaysShow),n);ck('pattern selects first',b.current.activeItems[0]?.name===n[0],b.current.activeItems[0]?.name);
await typed(b,'*.ts deep');n=names(b);ck('pattern and a word',n.length===1&&n[0]==='a/b/c/deep.ts',n);
await typed(b,'src/*/index.ts');n=names(b);ck('pattern with folders',n.length===2,n);
await typed(b,'lib/');n=names(b);ck('folders only',n.length===1&&n[0]==='src/lib',n);await typed(b,'/');n=names(b);ck('only / goes to the root, as before',b.search===undefined||!b.searching,[b.path.fsPath]);
b=await open();await key('f','KeyF',70);await done(b);await typed(b,'b/');n=names(b);ck('folders only, part of a name',n.length===2&&n.includes('a/b')&&n.includes('src/lib'),n);
await typed(b,'*.ts');b.current.activeItems=[b.current.items.find(i=>i.name==='src/app/main.ts')];b.onDidAccept();await until(()=>vscode.window.activeTextEditor?.document.fileName===f('src','app','main.ts'));ck('open from a pattern',vscode.window.activeTextEditor?.document.fileName===f('src','app','main.ts'));
// recent preferred
await vscode.window.showTextDocument(vscode.Uri.file(f('a','b','c','index.ts')));await sleep(400);
b=await open();await key('f','KeyF',70);await done(b);ck('recent file listed first',names(b)[0]==='a/b/c/index.ts',names(b).slice(0,3));await typed(b,'index');ck('recent file chosen',b.current.activeItems[0]?.name==='a/b/c/index.ts',b.current.activeItems[0]?.name);
await typed(b,'util');ck('other names still chosen',b.current.activeItems[0]?.name==='src/lib/util.ts',b.current.activeItems[0]?.name);
// dotfiles hidden
await key('i','KeyI',73);await done(b);ck('dotfiles hidden while searching',b.search==='names'&&!names(b).includes('.config/hidden.ts'),[b.search,names(b).filter(x=>x.startsWith('.'))]);await key('i','KeyI',73);await done(b);
// contents
await typed(b,'needle',100);await key('g','KeyG',71);await done(b);await sleep(600);await done(b);n=b.current.items.map(i=>i.label.replace(/^\$\([^)]*\) /,''));
ck('Ctrl+G: text in files',b.search==='contents'&&/^Text in files/.test(b.current.title)&&b.current.value==='needle',[b.search,b.current.title,b.current.value]);
ck('lines found',n.includes('README.md:1')&&n.includes('src/lib/util.ts:2')&&n.includes('a/b/c/deep.ts:3'),n);ck('ignored, excluded and binary left out',!n.some(x=>/dist|run\.log|node_modules|bin\.dat/.test(x)),n);ck('smart case',n.includes('src/app/main.ts:3')&&n.includes('.config/hidden.ts:1'),n);
const deep=b.current.items.find(i=>/deep\.ts:3/.test(i.label));ck('line shown',deep?.description==='the needle is here',deep?.description);
const cafe=b.current.items.find(i=>/main\.ts:3/.test(i.label));ck('column in characters',cafe?.position?.character===16,cafe?.position);
await typed(b,'Needle',900);await done(b);n=b.current.items.map(i=>i.label.replace(/^\$\([^)]*\) /,''));ck('capitals: case matters',n.length===1&&n[0]==='src/app/main.ts:3',n);
await typed(b,'needle *.ts',900);await done(b);n=b.current.items.map(i=>i.label.replace(/^\$\([^)]*\) /,''));ck('text and a pattern',n.length===4&&n.every(x=>/\.ts:/.test(x)),n);
await typed(b,'zzqqxx',900);await done(b);ck('not found',b.current.items.length===0&&/not found/.test(b.current.title),b.current.title);
await typed(b,'the needle',900);await done(b);b.current.activeItems=[b.current.items.find(i=>/deep/.test(i.label))];await sleep(100);b.onDidAccept();await until(()=>vscode.window.activeTextEditor?.document.fileName===f('a','b','c','deep.ts'));await until(()=>vscode.window.activeTextEditor?.selection.active.line===2);const sel=vscode.window.activeTextEditor?.selection.active;ck('opens at the line',sel?.line===2&&sel?.character===0,sel);
b=await open();await key('g','KeyG',71);await typed(b,'needle',900);await done(b);await key('Enter','Enter',13,mac?4:2);await sleep(800);ck('Ctrl+Enter opens a line to the side',vscode.window.tabGroups.all.length===2&&vscode.window.activeTextEditor?.selection.active.line>=0,vscode.window.tabGroups.all.length);await vscode.commands.executeCommand('workbench.action.joinAllGroups');
b=await open();await key('g','KeyG',71);await typed(b,'src/',900);ck('typing / does not go away',b.search==='contents'&&b.path.fsPath===base,[b.search,b.path.fsPath]);await key('g','KeyG',71);await done(b);ck('Ctrl+G again: back',b.search===undefined&&names(b).includes('README.md'),[b.search]);
await key('f','KeyF',70);await key('g','KeyG',71);await done(b);ck('Ctrl+F then Ctrl+G: contents',b.search==='contents');await key('f','KeyF',70);await done(b);ck('Ctrl+G then Ctrl+F: names',b.search==='names');
// keys listed
ck('Ctrl+G in the key list',b.keys?.()?.some?.(k=>k.key==='Ctrl + G')??true);
// without ripgrep
const realSpawn=cp.spawn;cp.spawn=()=>{throw Object.assign(new Error('spawn rg ENOENT'),{code:'ENOENT'})};
b=await open();await key('f','KeyF',70);await done(b);n=names(b);ck('without rg: names',n.includes('a/b/c/deep.ts')&&!n.some(x=>x.startsWith('dist/'))&&n.includes('emptydir'),n.filter(x=>/dist|deep|empty/.test(x)));
await key('g','KeyG',71);await typed(b,'needle',1200);await done(b);n=b.current.items.map(i=>i.label.replace(/^\$\([^)]*\) /,''));ck('without rg: contents',n.includes('a/b/c/deep.ts:3')&&!n.some(x=>/node_modules|bin\.dat/.test(x)),n);
cp.spawn=realSpawn;
// big tree
const big=f('big');for(let d=0;d<195;d++){fs.mkdirSync(path.join(big,'d'+d,'x'),{recursive:true});for(let i=0;i<100;i++)fs.writeFileSync(path.join(big,'d'+d,'x',`f${i}.txt`),i===7&&d===194?'deepneedle':'')}
let t0=Date.now();b=await open(big);await key('f','KeyF',70);await done(b);const tn=Date.now()-t0;n=names(b);ck(`19500 files under 195 folders listed (${tn} ms)`,n.length===19890&&!/only the first|incomplete/.test(b.current.title),[n.length,b.current.title]);
log.push('  limit: '+b.current.title);
await key('g','KeyG',71);t0=Date.now();await typed(b,'deepneedle',0);await until(()=>b.current.items.length===1,8000);ck(`text in 19500 files (${Date.now()-t0} ms)`,b.current.items[0]?.name==='d194/x/f7.txt',b.current.items.map(i=>i.name));
m.active.value?.dispose();
}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
