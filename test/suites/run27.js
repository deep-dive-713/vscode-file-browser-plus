const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os');
exports.run=async()=>{const log=[];const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp27-')))).fsPath;const f=(...a)=>path.join(base,...a);
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));const until=async(g,ms=6000)=>{const t=Date.now();while(Date.now()-t<ms){if(await g())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const wt=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wt.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{wt.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const key=async(k,code,vk,modifiers=0)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:vk,modifiers});await sleep(300)};
for(const n of ['1','2','3','4','5','open','start'])fs.writeFileSync(f(n+'.txt'),n+'\nx\n');
const ext=vscode.extensions.getExtension('deep-dive-713.file-browser-plus');await ext.activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;
const tabs=()=>vscode.window.tabGroups.all.flatMap(g=>g.tabs.map(t=>path.basename(t.input?.uri?.fsPath??t.label,'.txt'))).sort().join();
const shown=()=>path.basename(vscode.window.activeTextEditor?.document.fileName??'','.txt');
const show=async(n,o={preview:false})=>vscode.window.showTextDocument(vscode.Uri.file(f(n+'.txt')),o);
const sel=async(b,n)=>{b.current.activeItems=[b.items.find(i=>i.name===n+'.txt')]};
const see=async(b,n)=>{await sel(b,n);await until(()=>shown()===n);await sleep(300)};
for(const on of [false,true]){const T=`[enablePreview ${on}] `;
await vscode.workspace.getConfiguration().update('workbench.editor.enablePreview',on,true);await sleep(300);
const start=async()=>{m.active.value?.dispose();await sleep(200);await vscode.commands.executeCommand('workbench.action.closeAllEditors');await show('open');await show('start');await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await until(()=>!b.updating&&b.items.length>=7);await sleep(300);if(!/Preview.on/.test(b.current.prompt??b.current.placeholder))await key('p','KeyP',80,2);return b};
let b=await start();for(const n of ['1','2','3','4']){await see(b,n);ck(T+`preview of ${n}: one tab`,shown()===n&&tabs()===`${n},open,start`&&!b.disposed,[shown(),tabs()])}
b.current.activeItems=[b.items.find(i=>i.name==='1.txt')];await until(()=>shown()==='1');for(let i=0;i<3;i++){await key('ArrowDown','ArrowDown',40);await sleep(400)}ck(T+'with the arrow key',shown()==='4'&&tabs()==='4,open,start'&&!b.disposed,[shown(),tabs()]);
await see(b,'open');ck(T+'a file that was open',tabs()==='open,start',tabs());await see(b,'5');ck(T+'it stays open',tabs()==='5,open,start',tabs());
await key('Escape','Escape',27);await until(()=>shown()==='start');await sleep(400);ck(T+'Esc: tabs as before',tabs()==='open,start'&&shown()==='start',[tabs(),shown()]);
b=await start();await see(b,'2');await see(b,'3');b.onDidAccept();await sleep(900);ck(T+'Enter opens the previewed file',tabs()==='3,open,start'&&shown()==='3',[tabs(),shown()]);
b=await start();await see(b,'2');await sel(b,'5');b.onDidAccept();await sleep(900);ck(T+'Enter before its preview',tabs()==='5,open,start'&&shown()==='5',[tabs(),shown()]);
b=await start();await see(b,'2');await key('p','KeyP',80,2);await sleep(500);ck(T+'preview off: tabs as before',tabs()==='open,start'&&!b.disposed,[tabs(),b.disposed]);await key('p','KeyP',80,2);
b=await start();await see(b,'2');await vscode.window.activeTextEditor.edit(e=>e.insert(new vscode.Position(0,0),'z'));await sleep(200);await see(b,'3');ck(T+'an edited file is kept',tabs()==='2,3,open,start',tabs());
await vscode.workspace.textDocuments.find(d=>d.isDirty)?.save();
b=await start();await see(b,'2');await sel(b,'3');b.openActiveToSide();await sleep(1000);ck(T+'to the side',tabs()==='3,open,start'&&vscode.window.tabGroups.all.length===2&&shown()==='3',[tabs(),shown()]);
b=await start();await show('4',{viewColumn:2,preview:false});await show('start',{viewColumn:1,preview:false});b=m.active.value;if(!b){await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);b=m.active.value;b.current.ignoreFocusOut=true}await until(()=>!b.updating&&b.items.length>=7);await see(b,'4');await see(b,'5');ck(T+'open in another group: that one stays',tabs()==='4,5,open,start',tabs());
}
m.active.value?.dispose();await sleep(300);
}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
