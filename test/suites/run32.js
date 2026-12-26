const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os');
exports.run=async()=>{const log=[];const sleep=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp32-')))).fsPath;const f=(...a)=>path.join(base,...a);
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));const until=async(g,ms=6000)=>{const t=Date.now();while(Date.now()-t<ms){if(await g())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const wt=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wt.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{wt.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const dom=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true})).result.value;
const key=async(k,code,vk,modifiers=0,wait=500)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:vk,modifiers});await sleep(wait)};const mark=(w)=>key('m','KeyM',77,2,w);
const shot=async n=>{const r=await send('Page.captureScreenshot',{format:'png'});if(r?.data)fs.writeFileSync(process.env.FBP_OUT+'.'+n+'.png',Buffer.from(r.data,'base64'))};
const w=(p,c='')=>{fs.mkdirSync(path.dirname(f(p)),{recursive:true});fs.writeFileSync(f(p),c)};
w('a.txt','a');
await vscode.extensions.getExtension('deep-dive-713.file-browser-plus').activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;const V=m._vscode;

const fx=vscode.workspace.workspaceFolders[0].uri.fsPath;const clip=await vscode.env.clipboard.readText();
const run=async re=>{m.active.value?.dispose();await sleep(300);await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await b.stepIntoFolder(b.path.constructor.fromFilePath(fx));await until(()=>!b.updating);await sleep(400);b.current.activeItems=[b.items.find(i=>i.name==='README.md')];await sleep(200);await b.actions();await until(()=>!b.updating);b.runAction(b.items.find(i=>re.test(i.label)));await sleep(1200);return dom(`[...document.querySelectorAll('.notifications-toasts .notification-list-item-message')].map(e=>e.innerText).join('|')`)};
let t=await run(/Copy the path/);ck('absolute: notified',t.toLowerCase().includes(('Copied to the clipboard: '+path.join(fx,'README.md')).toLowerCase()),t);ck('  and copied',(await vscode.env.clipboard.readText()).toLowerCase()===path.join(fx,'README.md').toLowerCase());await shot('copied');
await vscode.commands.executeCommand('notifications.clearAll');t=await run(/relative path/);ck('relative: notified',t==='Copied to the clipboard: README.md',t);ck('  and copied',(await vscode.env.clipboard.readText())==='README.md');
await vscode.env.clipboard.writeText(clip);m.active.value?.dispose()}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
