const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os');
/* the size of a folder in the list, with what is shown after the other details */const sizeOf=i=>i?.folderSize?`${i.folderSize.size} ${i.folderSize.note}`.trim():'';
exports.run=async()=>{const log=[];const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp34-')))).fsPath;const f=(...a)=>path.join(base,...a);
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));const until=async(g,ms=6000)=>{const t=Date.now();while(Date.now()-t<ms){if(await g())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const wt=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wt.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{wt.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const dom=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true})).result.value;
const key=async(k,code,vk,modifiers=0,wait=500)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:vk,modifiers});await sleep(wait)};const mark=(w)=>key('m','KeyM',77,2,w);
const shot=async n=>{const r=await send('Page.captureScreenshot',{format:'png'});if(r?.data)fs.writeFileSync(process.env.FBP_OUT+'.'+n+'.png',Buffer.from(r.data,'base64'))};
const w=(p,c='')=>{fs.mkdirSync(path.dirname(f(p)),{recursive:true});fs.writeFileSync(f(p),c)};
w('d1/x.txt','x'.repeat(1000));w('d2/y.txt','y');w('a.txt','a');w('b.txt','b');
await vscode.extensions.getExtension('deep-dive-713.file-browser-plus').activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;const V=m._vscode;
const asked=[];let answers=[];const real=V.window.showQuickPick;V.window.showQuickPick=async(items,o)=>{asked.push({items:items.map(i=>i.label??i),o});const a=answers.shift();return a&&items.find(i=>a.test(i.label??i))};const infos=[];V.window.showInformationMessage=async t=>{infos.push(t)};const errs=[];V.window.showErrorMessage=async t=>{errs.push(t)};
const open=async()=>{m.active.value?.dispose();await sleep(200);await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await b.stepIntoFolder(b.path.constructor.fromFilePath(base));await until(()=>!b.updating);await sleep(500);return b};
const item=(b,n)=>b.items.find(i=>i.name===n),sel=async(b,n)=>{b.current.activeItems=[item(b,n)];await sleep(250)},marks=b=>[...b.marked].join(),act=b=>b.current.activeItems[0]?.name,settle=async b=>{await until(()=>!b.updating);await sleep(500)};

const b=await open();const cmd=n=>vscode.commands.executeCommand('file-browser-plus.'+n);const during=async(sel0,g)=>{await sel(b,sel0);const p=b.listAgain(b.path);const was=b.updating;await g();await p;await settle(b);return was};
let was=await during('d1',()=>cmd('calculateFolderSize'));await sleep(500);ck('Ctrl+U during a relisting',was&&/1000B/.test(sizeOf(item(b,'d1'))),[was,sizeOf(item(b,'d1'))]);
await during('a.txt',()=>cmd('toggleMark'));ck('Ctrl+M',marks(b)==='a.txt'&&act(b)==='b.txt',[marks(b),act(b)]);await sel(b,'a.txt');await mark();
await during('a.txt',()=>cmd('searchSubfolders'));ck('Ctrl+F',b.search==='names',b.search);if(b.search){await b.toggleSearch();await settle(b)}
await during('a.txt',()=>cmd('searchContents'));ck('Ctrl+G',b.search==='contents',b.search);if(b.search){await b.toggleContents();await settle(b)}
await during('a.txt',()=>cmd('changeSort'));ck('Ctrl+S',b.items.findIndex(i=>i.name==='d1')>=0&&/Newest/.test(b.hint()),b.hint());await b.changeSort();await b.changeSort();await settle(b);
await during('a.txt',()=>cmd('actions'));ck('Ctrl+A',b.inActions&&/a\.txt$/.test(b.path.fsPath),b.path.fsPath);if(b.inActions){await b.stepOut();await settle(b)}
await during('d1',()=>cmd('stepIn'));ck('right',/d1$/.test(b.path.fsPath),b.path.fsPath);if(/d1$/.test(b.path.fsPath)){await cmd('goBack');await settle(b)}
await during('d2',()=>b.onDidAccept());ck('Enter',/d2$/.test(b.path.fsPath),b.path.fsPath);if(/d2$/.test(b.path.fsPath)){await during('y.txt',()=>cmd('goBack'));ck('back',b.path.fsPath.toLowerCase()===base.toLowerCase(),b.path.fsPath)}
ck('no errors',errs.length===0,errs);m.active.value?.dispose()}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
