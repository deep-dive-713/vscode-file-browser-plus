const vscode=require('vscode'),fs=require('fs'),path=require('path');
exports.run=async()=>{
 const mark=process.env.FBP_OUT+'.mark';if(fs.existsSync(mark)){fs.appendFileSync(process.env.FBP_OUT,'after restart: '+(vscode.workspace.workspaceFolders||[]).map(f=>f.name).join()+'\n');return;}
 const log=[];let bad=0;const ck=(n,c,x='')=>{if(!c)bad++;log.push((c?'ok ':'NG ')+n+' '+(c?'':JSON.stringify(x)));};
 const pause=ms=>new Promise(r=>setTimeout(r,ms*(process.env.FBP_SLOW||1)));/* until the window has caught up too */const sleep=async ms=>{await pause(ms);await vscode.commands.executeCommand('setContext','fbpTest',1)};
 const until=async(f,ms=4000)=>{const t=Date.now();while(Date.now()-t<ms){if(f())return true;await sleep(20);}return false;};
 try{
 const ext=vscode.extensions.getExtension('deep-dive-713.file-browser-plus');await ext.activate();
 const ks=Object.keys(require.cache).filter(k=>/out.extension\.js$/.test(k)&&/file-browser-plus/.test(k));log.push(ks.join(' | '));const m=ks.length?require.cache[ks[0]].exports:require(path.join(ext.extensionPath,'out/extension.js'));log.push(Object.keys(m).join()+' '+typeof m.active?.value);
 const fx=path.normalize(process.env.FBP_FX);const cfg=vscode.workspace.getConfiguration('file-browser-plus');
 const errs=[];
 const open=async()=>{if(m.active.value)m.active.value.dispose();await vscode.commands.executeCommand('file-browser-plus.open');await sleep(50);const b=m.active.value;if(!b)throw new Error('no browser '+JSON.stringify(m.active));b.current.ignoreFocusOut=true;const P=b.path.constructor;await b.stepIntoFolder(P.fromFilePath(fx));await until(()=>!b.updating);await sleep(200);return [b,P];};
 const act=b=>b.current.activeItems[0];
 const type=async(b,v)=>{b.current.value=v;await sleep(350);};
 let [b,P]=await open();
 ck('natural order',b.items.filter(i=>i.name.startsWith('Ex')).map(i=>i.name).join()==='Ex_1.txt,Ex_2.txt,Ex_10.txt',b.items.map(i=>i.name));
 ck('size shown',/B/.test(b.items.find(i=>i.name==='README.md').description||''),b.items.map(i=>i.description));
 await type(b,'read');ck('read selects README',act(b)?.name==='README.md',act(b));
 await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
 await until(()=>vscode.window.activeTextEditor);ck('Enter opens README',(vscode.window.activeTextEditor?.document.fileName||'').endsWith('README.md'),vscode.window.activeTextEditor?.document.uri.toString());
 await vscode.commands.executeCommand('workbench.action.closeAllEditors');
 [b,P]=await open();await type(b,'zzz.txt');ck('no match selects new',act(b)?.action===0,act(b));
 await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
 await until(()=>vscode.window.activeTextEditor);ck('Enter opens untitled',vscode.window.activeTextEditor?.document.uri.scheme==='untitled',vscode.window.activeTextEditor?.document.uri.toString());
 await vscode.commands.executeCommand('workbench.action.closeAllEditors');
 // typed existing nested
 [b,P]=await open();await b.openNewFile(vscode.Uri.file(path.join(fx,'README.md')));await until(()=>vscode.window.activeTextEditor);
 ck('new file with existing name opens it',vscode.window.activeTextEditor?.document.uri.scheme==='file');
 await vscode.commands.executeCommand('workbench.action.closeAllEditors');
 [b,P]=await open();ck('new file on folder refused',(await b.openNewFile(vscode.Uri.file(path.join(fx,'src'))))===false&&!b.disposed);
 // tab completion into folder
 b.current.value='sr';await sleep(300);b.tabCompletion(true);await sleep(700);
 ck('tab into src once',path.basename(b.path.fsPath)==='src'&&b.current.value==='',[b.path.fsPath,b.current.value]);
 // back restores selection
 await b.stepOut();await sleep(400);ck('back selects src',act(b)?.name==='src',act(b));
 // slow provider
 const F=vscode.FileType;let delay=0;
 const prov={onDidChangeFile:new vscode.EventEmitter().event,watch(){return{dispose(){}}},stat(u){return{type:/\.txt$/.test(u.path)?F.File:F.Directory,ctime:0,mtime:0,size:1}},
  async readDirectory(u){await sleep(u.path.includes('slow')?800:0);if(u.path.endsWith('deny'))throw vscode.FileSystemError.NoPermissions(u);return u.path==='/r'||u.path==='/r/'?[['slow',F.Directory],['deny',F.Directory],['root.txt',F.File]]:[['inner',F.Directory],['inner.txt',F.File]];},readFile(){return new Uint8Array()},createDirectory(){},writeFile(){},delete(){},rename(){}};
 vscode.workspace.registerFileSystemProvider('fbpt',prov);
 const R=()=>new P(vscode.Uri.parse('fbpt:/r'));
 [b,P]=await open();await b.stepIntoFolder(R());await sleep(200);
 let p1=b.stepIntoFolder(R().append('slow'));await sleep(100);await b.stepOut();await p1;await sleep(1000);
 ck('late folder result dropped',b.items.some(i=>i.name==='root.txt')&&!b.updating,[b.path.fsPath,b.items.map(i=>i.name)]);
 p1=b.stepIntoFolder(R().append('slow'));await sleep(300);b.current.value='inner/';await p1;await sleep(1200);
 ck('typed while loading is handled',b.path.uri.path==='/r/slow/inner',b.path.uri.path);
 await b.stepIntoFolder(R());await sleep(200);await b.stepIntoFolder(R().append('deny'));await sleep(200);
 ck('unreadable folder: no stuck',!b.updating&&!b.current.busy&&b.items.length===0);
 await type(b,'../');await sleep(300);ck('../ after error works',b.path.uri.path.replace(/\/$/,'')==='/r',b.path.uri.path);
 // dead entry
 const real=fs.promises.lstat;fs.promises.lstat=(p,...a)=>String(p).endsWith('Ex_2.txt')?new Promise(()=>{}):real(p,...a);
 let t=Date.now();[b,P]=await open();ck('dead entry does not block',b.items.length>5&&Date.now()-t<2500,Date.now()-t);
 await sleep(800);ck('others filled in',!!b.items.find(i=>i.name==='README.md').description&&!b.items.find(i=>i.name==='Ex_2.txt').description.trim());
 fs.promises.lstat=real;
 // folder size
 const rd=fs.promises.readdir;const slowFor=re=>{fs.promises.readdir=async(p,...a)=>{if(re.test(String(p)))await sleep(1200);return rd(p,...a)}};
 const sel=async n=>{b.current.activeItems=[b.items.find(i=>i.name===n)];await sleep(80);};
 const startSize=async n=>{await sel(n);await b.actions();const x=b.calculateFolderSize();await sleep(300);return x&&{x};};
 const row=n=>b.items.find(i=>i.name===n)?.description||'';
 [b,P]=await open();slowFor(/node_modules$/);
 let j=b.sizeJob;await sel('node_modules');await b.actions();let sz=b.calculateFolderSize();await sleep(250);ck('spinner',/calculating/.test(row('node_modules')),row('node_modules'));
 await type(b,'test');b.current.activeItems=[b.current.items.find(i=>i.name==='test_ccc.txt')];await sz;await sleep(200);
 ck('size shown after',/Σ 4B\s.*\(1 file\)$/.test(row('node_modules')),row('node_modules'));
 ck('selection & new item kept',act(b)?.name==='test_ccc.txt'&&b.current.items.some(i=>i.action===0)&&b.current.value==='test',[act(b)?.name]);
 // actions do not cancel
 [b,P]=await open();await sel('node_modules');await b.actions();sz=b.calculateFolderSize();await sleep(250);await sel('README.md');await b.actions();ck('in actions',b.inActions);await sz;await b.stepOut();await sleep(200);
 ck('actions keep calculation',/Σ 4B/.test(row('node_modules')),row('node_modules'));
 // second job clears first
 [b,P]=await open();await sel('node_modules');await b.actions();sz=b.calculateFolderSize();await sleep(250);await sel('src');await b.actions();const s2=b.calculateFolderSize();await Promise.all([sz,s2]);await sleep(200);
 ck('no leftover spinner',!/calculating/.test(row('node_modules'))&&/Σ/.test(row('src')),[row('node_modules'),row('src')]);
 // leaving stops
 [b,P]=await open();await sel('node_modules');await b.actions();sz=b.calculateFolderSize();await sleep(250);await b.stepIntoFolder(P.fromFilePath(path.join(fx,'src')));await sz;await b.stepOut();await sleep(200);
 ck('leaving stops calculation',!/Σ|calculating/.test(row('node_modules')),row('node_modules'));
 fs.promises.readdir=async(p,...a)=>{if(/node_modules.p$/.test(String(p)))throw Object.assign(new Error('x'),{code:'EACCES'});return rd(p,...a)};
 [b,P]=await open();await sel('node_modules');await b.actions();await b.calculateFolderSize();ck('unreadable is lower bound',/Σ ≥ 0B\s.*\(0 files, 1 unreadable\)$/.test(row('node_modules')),row('node_modules'));
 fs.promises.readdir=rd;
 await cfg.update('hideIgnoredFiles',true,1);await cfg.update('labelIgnoredFiles',true,1);
 [b,P]=await open();await sel('node_modules');await b.actions();await b.calculateFolderSize();ck('label and size together',/Σ 4B.*\(in \.gitignore\).*\(1 file\)$/.test(row('node_modules')),row('node_modules'));

 // --- new features
 await cfg.update('hideIgnoredFiles',false,1);
 const labels=b=>b.items.map(i=>i.label).join('|');
 [b,P]=await open();b.current.value=path.parse(fx).root;await sleep(900);ck('drive root',b.path.fsPath.toLowerCase()===path.parse(fx).root.toLowerCase()&&b.items.length>3,b.path.fsPath);
 [b,P]=await open();b.current.value='/';await sleep(900);ck('slash root',b.path.fsPath.toLowerCase()===path.parse(fx).root.toLowerCase(),b.path.fsPath);
 b.current.value=path.join(fx,'src')+path.sep;await sleep(500);ck('absolute folder',b.path.fsPath.toLowerCase()===path.join(fx,'src').toLowerCase()&&b.items.some(i=>i.name==='in.txt'),b.path.fsPath);
 await b.stepOut();await sleep(300);ck('step out after absolute',b.items.some(i=>i.name==='README.md')&&act(b)?.name==='src',[b.path.fsPath,act(b)?.name]);
 b.current.value='src/lib/';await sleep(400);ck('relative nested',b.path.fsPath.toLowerCase()===path.join(fx,'src','lib').toLowerCase(),b.path.fsPath);
 b.current.value='~/';await sleep(900);ck('home',b.path.fsPath.toLowerCase()===require('os').homedir().toLowerCase(),b.path.fsPath);
 b.current.value=path.join(fx,'README.md');await sleep(400);await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');await until(()=>vscode.window.activeTextEditor);
 ck('pasted file path opens',vscode.window.activeTextEditor?.document.uri.fsPath.toLowerCase()===path.join(fx,'README.md').toLowerCase(),vscode.window.activeTextEditor?.document.uri.toString());
 await vscode.commands.executeCommand('workbench.action.closeAllEditors');
 [b,P]=await open();b.current.value=path.join(fx,'src');await sleep(400);await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');await sleep(500);ck('pasted folder path steps in',!b.disposed&&b.items.some(i=>i.name==='in.txt'),b.path.fsPath);
 [b,P]=await open();await sel('src');await b.actions();ck('offer add to workspace',/Add this folder/.test(labels(b)),labels(b));
 await b.stepOut();await sleep(200);await b.stepOut();await sleep(300);ck('workspace selected',act(b)?.name==='fx',act(b)?.name);await b.actions();ck('no offer when already in',!/Add this folder/.test(labels(b)),labels(b));
 const clip=await vscode.env.clipboard.readText();
 [b,P]=await open();await sel('README.md');await b.actions();await b.runAction(b.items.find(i=>/Copy the absolute path/.test(i.label)));ck('copy path',(await vscode.env.clipboard.readText()).toLowerCase()===path.join(fx,'README.md').toLowerCase());await vscode.env.clipboard.writeText(clip);
 [b,P]=await open();await sel('src');await b.actions();await b.runAction(b.items.find(i=>/terminal/.test(i.label)));await sleep(300);const T=vscode.window.terminals.at(-1);ck('terminal cwd',path.basename(T?.creationOptions.cwd?.fsPath||'')==='src'&&b.disposed,T?.creationOptions);T?.dispose();
 let dels=[];prov.delete=(u,o)=>{dels.push([u.path,o]);};
 const del=async(keys)=>{[b,P]=await open();await b.stepIntoFolder(R());await sleep(200);await sel('root.txt');await b.actions();const d=b.runAction(b.items.find(i=>/Delete/.test(i.label)));for(const k of keys){await sleep(500);if(k)await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');await sleep(80);await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');}await d;await sleep(300);};
 await del([0]);ck('cancel deletes nothing',dels.length===0,dels);
 await del([1,0]);ck('no trash, cancel: kept',dels.length===0,dels);
 await del([1,1]);ck('no trash, confirmed: deleted',dels.length===1&&dels[0][0]==='/r/root.txt',dels);
 ck('browser back after delete',!b.disposed&&!b.inActions);
 [b,P]=await open();await sel('src');await b.actions();
 fs.writeFileSync(mark,'1');fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\nbad '+bad+'\n');
 await b.runAction(b.items.find(i=>/Add this folder/.test(i.label)));await sleep(2500);
 fs.appendFileSync(process.env.FBP_OUT,'same host: '+(vscode.workspace.workspaceFolders||[]).map(f=>f.name).join()+'\n');return;
 }catch(e){bad++;log.push('EXC '+e.stack);}
 fs.writeFileSync(process.env.FBP_OUT,log.join('\n')+'\nbad '+bad+'\n');
};
