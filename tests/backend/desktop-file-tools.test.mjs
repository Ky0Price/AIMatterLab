import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createDesktopFileTools} from '../../backend/main/workspace/desktop-file-tools.mjs';
import {desktopFileToolNames as names} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {dshToolAllowed} from '../../agent/providers/dsh-policy.mjs';
import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';

async function setup(t,extra={}){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'aimatterlab-chat-files-')),root=path.join(temp,'workspace');
 await fs.mkdir(root);t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const data=new Map(),calls=[];
 const catalog={get:(kind,id)=>data.get(kind+id),put:(kind,id,value)=>data.set(kind+id,value),remove:(kind,id)=>data.delete(kind+id),transaction:fn=>fn()};
 const scope={provider:'deepseek',threadId:'first',sessionId:'desktop-file-first-session',checkCurrent:()=>true};
 const tools=createDesktopFileTools({workspace:()=>root,catalog,requestApproval:async(_owner,details)=>{calls.push(details);return false;},...extra});
 const call=(name,args)=>tools.call(name,args,scope);
 return {temp,root,scope,tools,call,calls};
}
test('worker-free ordinary chat exposes the same desktop tools through the authenticated provider endpoint',async t=>{
 const f=await setup(t),mcp=new TerminalMcp({terminal:{tools:()=>[]},desktopTools:f.tools});
 await mcp.start();t.after(()=>mcp.close());
 const {provider,threadId,sessionId}=f.scope;
 mcp.bindProviderContext(provider,{threadId},{sessionId});
 const connection=mcp.providerConnection(provider,sessionId);
 const request=async(method,params)=>{
  const response=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal(response.status,200);return (await response.json()).result;
 };
 const inventory=(await request('tools/list',{})).tools.map(item=>item.name);
 for(const name of Object.values(names)){assert(inventory.includes(name));assert(dshToolAllowed(name,false));}
 const listed=await request('tools/call',{name:names.list,arguments:{}});
 assert.equal(JSON.parse(listed.content[0].text).workspace,await fs.realpath(f.root));
});
test('inside writes, reviewed external writes, external reads and separate conversation receipts',async t=>{
 let allow=false;const approvals=[];
 const f=await setup(t,{requestApproval:async(scope,details)=>{approvals.push([scope.threadId,details]);return allow;}});
 const inside={path:'a.txt',content:'first text',expected_sha256:null,request_id:'first'};
 const first=await f.call(names.write,inside);assert.equal(first.status,'written');
 assert.equal((await f.call(names.write,inside)).sha256,first.sha256);
 const second={...inside,request_id:'second',content:'下一版',expected_sha256:first.sha256};
 assert.equal((await f.call(names.write,second)).status,'written');
 assert.equal((await f.call(names.read,{path:inside.path})).text,'下一版');
 const external={...inside,path:path.join(f.temp,'external.txt'),request_id:'outside'};
 await assert.rejects(f.call(names.write,external),/declined/);
 await assert.rejects(fs.stat(external.path),{code:'ENOENT'});
 allow=true;assert.equal((await f.call(names.write,external)).status,'written');
 assert.equal(approvals.length,2);assert.equal(approvals[1][1].content,inside.content);
 assert.equal((await f.call(names.read,{path:external.path})).text,inside.content);
 assert.equal((await f.tools.call(names.status,{request_id:'outside'},{...f.scope,threadId:'other'})).status,'not_found');
});
test('a junction to the outside is reviewed by physical target, and stale, private and declined requests never mutate files',async t=>{
 let valid=true;const seen=[];
 const f=await setup(t,{requestApproval:async(_scope,details)=>{seen.push(details);valid=false;return true;}});
 f.scope.checkCurrent=()=>valid;
 const outside=path.join(f.temp,'external');await fs.mkdir(outside);
 await fs.symlink(outside,path.join(f.root,'link'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(f.call(names.write,{path:'link/changed',expected_sha256:null,content:'test',request_id:'redirect'}),/interrupted/);
 assert.equal(seen[0].path,path.join(await fs.realpath(outside),'changed'));
 assert.deepEqual(await fs.readdir(outside),[]);
 valid=true;await assert.rejects(f.call(names.read,{path:'.ssh/config'}),/private/);
});
test('the source-start root is readable and explicitly read-only runtime files cannot be overwritten',async t=>{
 // A source checkout may itself be under a protected .studio directory. Exercise the
 // exact entry bytes in an isolated public source root, without relaxing that boundary.
 const f=await setup(t,{readOnlyRoots:()=>[path.join(f.root,'desktop')]}),root=f.root;
 await fs.mkdir(path.join(root,'desktop'));
 await fs.copyFile(fileURLToPath(new URL('../../desktop/entry.mjs',import.meta.url)),path.join(root,'desktop','entry.mjs'));
 const listed=await f.call(names.list,{path:'.'});assert.equal(listed.workspace,await fs.realpath(root));
 assert(listed.entries.some(item=>item.name==='desktop'));
 assert.match((await f.call(names.read,{path:'desktop/entry.mjs'})).text,/electron/);
 await assert.rejects(f.call(names.write,{path:'desktop/entry.mjs',expected_sha256:null,content:'Must not write',request_id:'runtime'}),/operation_declined_by_user/);
 assert.equal(f.calls.at(-1)?.risk_level,'high');
 assert.equal(f.calls.at(-1)?.boundary_reason,'readonly_source_write');
});
test('paged UTF-8 files return a whole-file digest for guarded replacement',async t=>{
 const f=await setup(t),content='a'.repeat(65535)+'资料'.repeat(3000);
 await fs.writeFile(path.join(f.root,'large.txt'),content);
 const first=await f.call(names.read,{path:'large.txt'}),second=await f.call(names.read,{path:'large.txt',offset:first.next_offset});
 assert.equal(first.text+second.text,content);
 assert.equal(first.sha256,createHash('sha256').update(content).digest('hex'));
 assert.equal(second.sha256,first.sha256);
 assert.equal((await f.call(names.write,{path:'large.txt',content:'replaced',expected_sha256:first.sha256,request_id:'large'})).status,'written');
});
test('an unconfirmed launch reuses its original receipt without running again',async t=>{
 let calls=0;
 const f=await setup(t,{runProgram:async options=>{calls++;options.check();options.onDispatch();throw Error('Lost completion');}});
 await fs.writeFile(path.join(f.root,'program'),'fixture');
 const args={program:'program',arguments:[],request_id:'run'};
 assert.equal((await f.call(names.run,args)).operation_state,'unconfirmed');
 assert.equal((await f.call(names.run,args)).operation_state,'unconfirmed');assert.equal(calls,1);
});
test('the selected local Linux namespace binds one approved output and protects the rest of the desktop',{
 skip:process.env.AIMATTERLAB_TEST_LINUX_SANDBOX!=='1',timeout:120000
},async t=>{
 const f=await setup(t,{distribution:()=>process.env.STUDIO_WSL_DISTRO,requestApproval:async()=>true});
 const external=path.join(f.temp,'outside.txt'),approved=path.join(f.temp,'approved.txt');
 await fs.writeFile(external,'unchanged');await fs.writeFile(approved,'before');
 const privateDirectory=path.join(f.root,'.ssh');await fs.mkdir(privateDirectory);await fs.writeFile(path.join(privateDirectory,'protected'),'private fixture');
 const shared=path.join(f.temp,'shared');await fs.writeFile(shared,'original');await fs.link(shared,path.join(f.root,'alias'));
 const source=[
  'from pathlib import Path',
  'import os,sys,socket',
  "Path('made.txt').write_text('inside')",
  "Path(sys.argv[1]).write_text('reviewed')",
  'try:',
  " Path(sys.argv[2]).write_text('unexpected')",
  'except OSError as exc: assert exc.errno in (1,13,30)',
  "else: raise RuntimeError('Read-only external file was writable')",
  "assert not Path('/init').exists() and not Path('/run/WSL').exists()",
  'try: socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)',
  'except PermissionError: pass',
  "else: raise RuntimeError('Host socket access was available')",
  'try:',
  " Path('.ssh/protected').read_bytes()",
  'except (PermissionError,FileNotFoundError): pass',
  "else: raise RuntimeError('Private data was readable')",
  'try:',
  " Path('alias').write_text('unreviewed')",
  'except OSError as exc: assert exc.errno in (1,13,30)',
  "else: raise RuntimeError('Shared inode was writable')",
  "print('outside-denied')",
 ].join('\n');
 const result=await f.call(names.run,{program:'/usr/bin/python3',arguments:['-I','-c',source,approved,external],readable_files:[external],writable_files:[approved],request_id:'sandbox'});
 assert.equal(result.status,'completed',JSON.stringify(result));assert.match(result.stdout,/outside-denied/);
 assert.equal(await fs.readFile(path.join(f.root,'made.txt'),'utf8'),'inside');assert.equal(await fs.readFile(external,'utf8'),'unchanged');
 assert.equal(await fs.readFile(approved,'utf8'),'reviewed');
 assert.equal(await fs.readFile(shared,'utf8'),'original');
});
