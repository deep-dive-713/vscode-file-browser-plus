const vscode=require('vscode'),fs=require('fs'),path=require('path'),os=require('os');
const mac=process.platform==='darwin';
exports.run=async()=>{const log=[];const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};const win=process.platform==='win32';
const base=vscode.Uri.file(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fbp20-')))).fsPath;const p=(...a)=>path.join(base,...a);
const ck=(n,c,x)=>log.push((c?'ok ':'NG ')+n+(c?'':' '+JSON.stringify(x)));
const until=async(f,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(40)}return false};
try{
const list=await(await fetch(`http://127.0.0.1:${process.env.FBP_PORT}/json`)).json();const ws=new WebSocket(list.find(t=>t.type==='page'&&/workbench/.test(t.url)).webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const w=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);w.get(m.id)?.(m.result)};const send=(method,params)=>new Promise(r=>{w.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const dom=async e=>(await send('Runtime.evaluate',{expression:e})).result.value;
const shot=async n=>{await sleep(500);const s=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.FBP_OUT+'.'+n+'.png',Buffer.from(s.data,'base64'))};
const key=async(k,code,modifiers=2)=>{for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:k,code:/^[a-z]$/i.test(k)?'Key'+k.toUpperCase():k,windowsVirtualKeyCode:code,modifiers});await sleep(700)};
const w1=(n,t,ageMin)=>{fs.mkdirSync(path.dirname(p(n)),{recursive:true});fs.writeFileSync(p(n),t);const d=new Date(Date.now()-ageMin*60000);fs.utimesSync(p(n),d,d)};
w1('big.log','x'.repeat(5000),60*24*400);w1('mid.py','print(1)\n',600);w1('new.txt','newest\n',1);w1('a.json','{}',900);w1('sub/in.txt','in',5);w1('pic.png','\x00\x01\x02\x00',300);
fs.utimesSync(p('sub'),new Date(Date.now()-120*60000),new Date(Date.now()-120*60000));
if(!win)fs.symlinkSync(p('mid.py'),p('link.py'));
const ext=vscode.extensions.getExtension('deep-dive-713.file-browser-plus');await ext.activate();const m=require.cache[Object.keys(require.cache).find(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k))].exports;
const V=m._vscode;let answers=[],asked=[];const infos=[];
V.window.showQuickPick=async(items,o)=>{asked.push({items,o});const a=answers.shift();return a===undefined?undefined:items.find(i=>a.test(i.label??i))};
V.window.showInputBox=async o=>{asked.push(o);const a=answers.shift();return a==='default'?o.value:a};
V.window.showErrorMessage=async t=>{infos.push(t)};V.window.showInformationMessage=async t=>{infos.push(t)};
const open=async(d=base)=>{m.active.value?.dispose();await sleep(150);await vscode.commands.executeCommand('file-browser-plus.open');await until(()=>m.active.value);const b=m.active.value;b.current.ignoreFocusOut=true;await b.stepIntoFolder(b.path.constructor.fromFilePath(d));await until(()=>!b.updating);await sleep(300);return b};
const names=b=>b.items.filter(i=>i.action===undefined).map(i=>i.name);
const act=b=>b.current.activeItems[0];
const runA=async(b,n,re)=>{b.current.activeItems=[b.items.find(i=>i.name===n)];await sleep(100);await b.actions();const it=b.items.find(i=>re.test(i.label));if(!it)throw new Error('no action '+re+b.items.map(i=>i.label));await b.runAction(it);await sleep(500)};
const text=()=>vscode.window.activeTextEditor?.document;
const isFile=n=>path.basename(text()?.fileName||'')===n;

const part=process.env.FBP_PART;let b,r;if(part!=='B'){
// icons
for(const theme of ['vs-seti',null,'vs-minimal']){await vscode.workspace.getConfiguration('workbench').update('iconTheme',theme,vscode.ConfigurationTarget.Global);await sleep(1200);const b=await open();
const r=JSON.parse(await dom(`JSON.stringify([...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r=>{const i=r.querySelector('.quick-input-list-icon');const l=r.querySelector('.label-name').getBoundingClientRect();const c=r.querySelector('.monaco-icon-label');const g=s=>getComputedStyle(i,'::before').content;return [r.querySelector('.label-name').textContent,i?i.className:'-',c.className,Math.round(l.left),r.querySelector('.label-description')?.textContent||'',i?g():'' ,getComputedStyle(c,'::before').content]}))`));
log.push(theme+' '+JSON.stringify(r.slice(0,4)));ck('names start at the same place '+theme,new Set(r.map(x=>x[3])).size===1,r);ck('no path shown '+theme,!r.some(x=>x[4].includes('fbp20')&&!x[4].includes('→')),r);await shot('icons_'+theme)}
await vscode.workspace.getConfiguration('workbench').update('iconTheme',undefined,vscode.ConfigurationTarget.Global);
// sort
b=await open();ck('name order, folders first',names(b)[0]==='sub',names(b));ck('time column',/ \d\d:\d\d/.test(b.items.find(i=>i.name==='new.txt').description)&&/ 20\d\d/.test(b.items.find(i=>i.name==='big.log').description),b.items.map(i=>i.description));
await key('s',83);await until(()=>!b.updating);ck('Ctrl+S newest first',names(b).slice(0,3).join()==='new.txt,sub,pic.png',names(b));ck('top selected',act(b)?.name==='new.txt',act(b)?.name);ck('title tells',/Newest.first/.test(b.current.prompt),b.current.prompt);await shot('sorted');
await key('s',83);ck('largest first, folders last',names(b)[0]==='big.log'&&names(b).at(-1)==='sub',names(b));
await b.stepIntoFolder(b.path.append('sub'));ck('kept in another folder',/Largest/.test(b.current.prompt),b.current.prompt);await b.stepOut();b.current.activeItems=[b.items.find(i=>i.name==='mid.py')];await sleep(100);await b.actions();ck('not in the title of actions',!/Largest/.test(b.current.prompt),b.current.prompt);await b.stepOut();
await key('s',83);ck('back to names',names(b)[0]==='sub'&&!/first/.test(b.current.prompt),names(b));
// duplicate
answers=['default'];await runA(b,'mid.py',/Duplicate/);ck('duplicate file',fs.existsSync(p('mid_copy.py'))&&act(b)?.name==='mid_copy.py'&&!b.inActions,[fs.readdirSync(base),act(b)?.name]);
answers=['default'];await runA(b,'sub',/Duplicate/);ck('duplicate folder',fs.existsSync(p('sub_copy/in.txt')),fs.readdirSync(base));
answers=[];await runA(b,'mid.py',/Duplicate/);ck('duplicate cancelled',!fs.existsSync(p('mid_copy2.py'))&&act(b)?.name==='mid.py',act(b)?.name);
// reveal
{const real=V.commands.executeCommand;let got;V.commands.executeCommand=(c,...a)=>{if(c==='revealFileInOS'){got=a[0].fsPath;return Promise.resolve()}return real.call(V.commands,c,...a)};await runA(b,'mid.py',/Show in/);ck('reveal',got===p('mid.py')&&b.disposed,got);V.commands.executeCommand=real;ck('reveal command exists',(await vscode.commands.getCommands()).includes('revealFileInOS'))}
}if(part!=='A'){
// preview
await vscode.window.showTextDocument(vscode.Uri.file(p('a.json')),{preview:false});text()&&(vscode.window.activeTextEditor.selection=new vscode.Selection(0,1,0,1));
b=await open();b.current.ignoreFocusOut=false;const sel=async n=>{b.current.activeItems=[b.items.find(i=>i.name===n)];await sleep(900)};
await sel('mid.py');ck('preview is off at first',isFile('a.json'),text()?.fileName);
await key('p',80);await until(()=>isFile('mid.py'));ck('Ctrl+P previews',isFile('mid.py')&&!b.disposed,text()?.fileName);
await sel('new.txt');ck('preview is told',/Preview.on/.test(b.current.prompt),b.current.prompt);ck('follows the selection',isFile('new.txt')&&!b.disposed,text()?.fileName);await shot('preview');
await key('ArrowUp',38,0);await sleep(500);ck('list keeps the keyboard',!b.disposed&&act(b)?.name!=='new.txt',act(b)?.name);
await sel('pic.png');ck('binary is skipped quietly',!b.disposed&&infos.length===0,infos);await sel('mid.py');
await key('p',80);ck('off brings the editor back, list stays',isFile('a.json')&&!b.disposed,[text()?.fileName,b.disposed]);await key('p',80);await sleep(600);
await key('Escape',27,0);await sleep(700);ck('Esc brings the editor back',b.disposed&&isFile('a.json')&&vscode.window.activeTextEditor.selection.active.character===1,[b.disposed,text()?.fileName]);
ck('no tab left',vscode.window.tabGroups.all.flatMap(g=>g.tabs).map(t=>t.label).join()==='a.json',vscode.window.tabGroups.all.flatMap(g=>g.tabs).map(t=>t.label));
const stored=()=>{const K=Object.keys(require.cache).find(k=>/recent\.js$/.test(k)&&/file-browser-plus/.test(k));return require.cache[K].exports.recent([])};
ck('previews not remembered',!stored().files.includes(p('new.txt')),stored());
b=await open();b.current.ignoreFocusOut=false;await sel('new.txt');ck('still on',isFile('new.txt'));await key('Enter',13,0);await sleep(700);ck('Enter keeps it',isFile('new.txt')&&b.disposed&&stored().files[0]===p('new.txt'),[text()?.fileName,stored()]);
b=await open();await key('p',80);ck('off again',!(await (async()=>{await sel('mid.py');return isFile('mid.py')})()));
// recent
b.dispose();await sleep(200);for(const n of ['mid.py','sub/in.txt','a.json']){await vscode.window.showTextDocument(vscode.Uri.file(p(n)));await sleep(200);log.push('  now '+text()?.fileName+' '+JSON.stringify(stored()))}
ck('recent order',stored().files.slice(0,3).map(f=>path.basename(f)).join()==='a.json,in.txt,mid.py'&&stored().folders.slice(0,2).join()===[base,p('sub')].join(),stored());
b=await open();await key('b',66);await shot('recent');const rows=async()=>JSON.parse(await dom(`JSON.stringify([...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r=>[r.querySelector('.label-name').textContent.trim(),(e=>e&&e.offsetParent?e.textContent:'')(r.querySelector('.quick-input-list-separator')),r.className.includes('focused')]))`));
r=await rows();const f=r.map(x=>x[0]);ck('lists recent, not the current ones',f.includes('sub')&&f.includes('in.txt')&&!f.includes('a.json')&&!f.includes(path.basename(base)),r);ck('headings',r.some(x=>/Recent folders/.test(x[1]))&&r.some(x=>/Recent files/.test(x[1])),r);
const at=r.findIndex(x=>x[0]==='in.txt'),now=r.findIndex(x=>x[2]);for(let i=now;i<at;i++)await key('ArrowDown',40,0);await key('Delete',46,0);r=await rows();ck('Delete forgets, file kept, next selected',!r.some(x=>x[0]==='in.txt')&&fs.existsSync(p('sub/in.txt'))&&r.findIndex(x=>x[2])===Math.min(at,r.length-1),r);
for(let i=0;i<20;i++){r=await rows();if(r.find(x=>x[2])?.[0]==='sub')break;await key('ArrowUp',38,0)}await key('Enter',13,0);ck('opens a recent folder',b.path.fsPath.toLowerCase()===p('sub').toLowerCase()&&!b.disposed,b.path.fsPath);b.dispose();
await vscode.workspace.getConfiguration('file-browser-plus').update('recentMaxItems',0,vscode.ConfigurationTarget.Global);const n0=JSON.stringify(stored());await vscode.window.showTextDocument(vscode.Uri.file(p('mid.py')));await sleep(300);ck('0 lists none',stored().files.length===0);await vscode.workspace.getConfiguration('file-browser-plus').update('recentMaxItems',undefined,vscode.ConfigurationTarget.Global);ck('0 remembers none',!/mid\.py"\]/.test(JSON.stringify(stored()))&&stored().files[0]!==p('mid.py'),stored());
}if(part!=='B'){
// save
infos.length=0;await vscode.commands.executeCommand('file-browser-plus.saveNewFile');await sleep(300);ck('saved file is refused',!m.active.value&&infos.length===1,infos);
const fresh=async(content,language)=>{const d=await vscode.workspace.openTextDocument({content,language});await vscode.window.showTextDocument(d);await sleep(500);return d};
const startSave=async d=>{await until(()=>m.active.value?.saving);b=m.active.value;b.current.ignoreFocusOut=true;await until(()=>!b.updating);await b.stepIntoFolder(b.path.constructor.fromFilePath(d));await sleep(400)};
await fresh('import os\n日本語','python');vscode.window.activeTextEditor.selection=new vscode.Selection(1,1,1,1);
ck('button in the editor title',await dom(`[...document.querySelectorAll('.editor-actions .action-label')].some(e=>/Save New File/.test(e.getAttribute('aria-label')||e.title))`));
await key('S',83,mac?12:10);ck('Ctrl+Shift+S',!!m.active.value?.saving,m.active.value);await startSave(base);ck('title',/^Save "Untitled-\d+\.py" to: /.test(b.current.title),b.current.title);await shot('save');
await b.stepIntoFolder(b.path.append('sub'));b.current.value='mi';await sleep(400);await b.stepOut();b.current.value='mid';await sleep(500);ck('typed name is selected, not mid.py',act(b)?.name==='mid'&&/Save here/.test(act(b)?.description),act(b));await shot('save_typed');
b.current.value='mid.py';await sleep(500);infos.length=0;await key('Enter',13,0);ck('existing name is refused',!b.disposed&&/exists/.test(infos[0]||'')&&fs.readFileSync(p('mid.py'),'utf8')==='print(1)\n',infos);
b.current.value='out1.py';await sleep(500);await key('Enter',13,0);await sleep(900);ck('saved',fs.existsSync(p('out1.py'))&&fs.readFileSync(p('out1.py'),'utf8').replace(/\r/g,'')==='import os\n日本語',infos);
ck('shown in its place, cursor kept',isFile('out1.py')&&!text().isDirty&&vscode.window.activeTextEditor.selection.active.line===1&&!vscode.workspace.textDocuments.some(d=>d.isUntitled&&d.getText()),[text()?.fileName,vscode.workspace.textDocuments.map(d=>d.uri.toString())]);
await fresh('x','json');await vscode.commands.executeCommand('file-browser-plus.saveNewFile');await startSave(base);answers=['default'];asked=[];await b.runAction(b.items.find(i=>/here$/.test(i.label)));await sleep(900);ck('save here suggests a name',fs.readdirSync(base).some(n=>/^Untitled-\d+\.json$/.test(n)),[asked,fs.readdirSync(base)]);
const d=await fresh('keep','plaintext');await vscode.commands.executeCommand('file-browser-plus.saveNewFile');await startSave(base);await key('Escape',27,0);ck('Esc keeps the new file unsaved',b.disposed&&!d.isClosed&&d.isDirty&&d.getText()==='keep',[b.disposed,d.isClosed]);await vscode.window.showTextDocument(d);await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
b=await open();await key('h',72);await shot('keys');await key('Escape',27,0);
// chmod -R
const st=Object.keys(require.cache).find(k=>/out.stat\.js$/.test(k)&&/file-browser-plus/.test(k));const c=await require.cache[st].exports.countTree(p('sub'),5000);ck('count',c.folders===1&&c.files===1&&c.complete,c);
asked=[];answers=[/Cancel/];ck('chmod -R asks, cancel',await m._perm.confirmChmod(p('sub'),'u+x')===false&&/2 items/.test(asked[0].items[1].label)&&/1 folder and 1 file\./.test(asked[0].o.placeHolder),asked);
if(!win){const mode=f=>(fs.statSync(p(f)).mode&0o777).toString(8);const before=mode('sub/in.txt');answers=['u+x',/Cancel/];await m._perm.askAndChmod({paths:[p('sub')],recursive:true,hasFolder:true,description:'sub'});ck('cancel changes nothing',mode('sub/in.txt')===before);answers=['u+x',/Change/];await m._perm.askAndChmod({paths:[p('sub')],recursive:true,hasFolder:true,description:'sub'});ck('go changes',(fs.statSync(p('sub/in.txt')).mode&0o100)!==0,mode('sub/in.txt'));ck('link keeps its icon',/symlink/.test(b.items.find(i=>i.name==='link.py').iconPath.id))}
}m.active.value?.dispose();
}catch(e){log.push('EXC '+e.stack)}fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\n');fs.rmSync(base,{recursive:true,force:true})};
