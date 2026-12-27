const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os');
const mac=process.platform==='darwin';
exports.run=async()=>{const log=[];const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp26-')))).fsPath;const f=(...a)=>path.join(base,...a);
const w=(p,c='')=>{fs.mkdirSync(path.dirname(f(p)),{recursive:true});fs.writeFileSync(f(p),c)};
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));const until=async(g,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await g())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const wt=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wt.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{wt.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const key=async(k,code,vk,modifiers=0)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:vk,modifiers});await sleep(500)};
const back=()=>mac?key('-','Minus',189,2):key('ArrowLeft','ArrowLeft',37,1),fwd=()=>mac?key('_','Minus',189,10):key('ArrowRight','ArrowRight',39,1),into=()=>key('ArrowRight','ArrowRight',39),up=()=>key('ArrowLeft','ArrowLeft',37);
w('src/lib/util.ts');w('src/app/main.ts');w('a.txt');w('z/zz.txt');fs.mkdirSync(f('gone'));
const ext=vscode.extensions.getExtension('deep-dive-713.file-browser-plus');await ext.activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;
const open=async(d=base)=>{m.active.value?.dispose();await sleep(150);await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await b.stepIntoFolder(b.path.constructor.fromFilePath(d));await until(()=>!b.updating);await sleep(200);return b};
const done=async b=>{await until(()=>!b.updating&&!b.walking&&!b.current.busy,8000);await sleep(200)};
const select=async(b,name)=>{b.current.activeItems=[b.current.items.find(i=>i.name===name)];await sleep(150)};
const at=b=>path.relative(base,b.path.fsPath).replace(/\\/g,'/')||'.';const sel=b=>b.current.activeItems[0]?.name;
let b=await open();await select(b,'src');await into();await done(b);await select(b,'lib');await into();await done(b);ck('into src/lib',at(b)==='src/lib',at(b));
await back();await done(b);ck('Alt+← back to src, lib selected',at(b)==='src'&&sel(b)==='lib',[at(b),sel(b)]);
await back();await done(b);ck('Alt+← back to top, src selected',at(b)==='.'&&sel(b)==='src',[at(b),sel(b)]);
await fwd();await done(b);ck('Alt+→ forward to src',at(b)==='src'&&sel(b)==='lib',[at(b),sel(b)]);
await fwd();await done(b);ck('Alt+→ forward to src/lib',at(b)==='src/lib',at(b));
await fwd();await done(b);ck('Alt+→ at the end does nothing',at(b)==='src/lib'&&b.current.title===b.path.fsPath,[at(b),b.current.title]);
await back();await done(b);await select(b,'app');await into();await done(b);ck('a new folder after going back',at(b)==='src/app',at(b));
await fwd();await done(b);ck('forward history cleared by a new folder',at(b)==='src/app',at(b));
await up();await done(b);ck('← to the parent',at(b)==='src'&&sel(b)==='app',[at(b),sel(b)]);
await back();await done(b);ck('Alt+← after ← goes back down',at(b)==='src/app',at(b));
await back();await done(b);await back();await done(b);ck('Alt+← twice: src, then top',at(b)==='.',at(b));
// action list
await select(b,'z');await into();await done(b);await select(b,'zz.txt');await key('a','KeyA',65,2);await done(b);ck('actions on a file',b.inActions,b.inActions);
await back();await done(b);ck('Alt+← from the actions goes back a folder',!b.inActions&&at(b)==='.',[b.inActions,at(b)]);
await fwd();await done(b);ck('Alt+→ again from there',!b.inActions&&at(b)==='z',[b.inActions,at(b)]);
// search
await key('f','KeyF',70,2);await done(b);ck('searching',b.search==='names');await select(b,'zz.txt');await sleep(100);
await back();await done(b);ck('Alt+← ends the search',b.search===undefined&&at(b)==='.',[b.search,at(b)]);
await fwd();await done(b);ck('Alt+→ forward, not searching',b.search===undefined&&at(b)==='z',[b.search,at(b)]);
// bookmark-like jump and typed path
await b.stepIntoFolder(b.path.constructor.fromFilePath(f('src','lib')));await done(b);await back();await done(b);ck('jump then Alt+←',at(b)==='z',at(b));await up();await done(b);
// a folder deleted meanwhile
await select(b,'gone');await into();await done(b);await back();await done(b);fs.rmdirSync(f('gone'));await fwd();await done(b);
ck('forward to a deleted folder does not break the list',m.active.value===b&&!b.updating,[at(b),b.current.title]);await back();await done(b);ck('and back again works',at(b)==='.',at(b));
// keys
const ks=m._keys.listKeys(b).map(k=>k.key);ck('keys listed',ks.includes(mac?'Ctrl + -':'Alt + ←')&&ks.includes(mac?'Ctrl + Shift + -':'Alt + →'),ks);
// buttons
{const dom=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true})).result.value;const click=async re=>{const p=JSON.parse(await dom(`(()=>{const e=[...document.querySelectorAll('.quick-input-titlebar .action-label')].find(e=>${re}.test(e.getAttribute('aria-label')||''));const r=e.getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2,r.width])})()`));for(const type of ['mouseMoved','mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,x:p[0],y:p[1],button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1});await sleep(700);return p[2]};
await b.stepIntoFolder(b.path.constructor.fromFilePath(f('src')));await done(b);let wd=await click('/^Back to the folder/');await done(b);ck('back button',at(b)==='.'&&wd>10&&!b.disposed,[at(b),wd]);const r=await send('Page.captureScreenshot',{format:'png'});if(r?.data)fs.writeFileSync(process.env.FBP_OUT+'.buttons.png',Buffer.from(r.data,'base64'));wd=await click('/^Forward again/');await done(b);ck('forward button',at(b)==='src'&&wd>10&&!b.disposed,[at(b),wd]);await b.stepIntoFolder(b.path.constructor.fromFilePath(base));await done(b)}
// the typed text is not touched by Alt+←
await b.stepIntoFolder(b.path.constructor.fromFilePath(f('src')));await done(b);b.current.value='li';await sleep(300);await back();await done(b);ck('Alt+← with typed text',at(b)==='.'&&b.current.value==='',[at(b),b.current.value]);
// kept after closing the list
b=await open(f('src','lib'));await select(b,'util.ts');await key('Escape','Escape',27);await until(()=>!m.active.value);ck('Esc closes',!m.active.value);
await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);b=m.active.value;b.current.ignoreFocusOut=true;await done(b);await b.stepIntoFolder(b.path.constructor.fromFilePath(base));await done(b);
await back();await done(b);await back();await done(b);ck('after opening again, Alt+← goes to the folder before, same item selected',at(b)==='src/lib'&&sel(b)==='util.ts',[at(b),sel(b)]);
await fwd();await done(b);await fwd();await done(b);ck('and Alt+→ comes back',at(b)==='.',at(b));
// the folder is listed again when opening from an editor there, without adding it twice
await vscode.window.showTextDocument(vscode.Uri.file(f('src','app','main.ts')));await sleep(300);m.active.value?.dispose();await sleep(150);
await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);b=m.active.value;b.current.ignoreFocusOut=true;await done(b);ck('opened in the file folder',at(b)==='src/app',at(b));
await back();await done(b);ck('Alt+← goes to where the list was before',at(b)==='.',at(b));
m.active.value?.dispose();
}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
