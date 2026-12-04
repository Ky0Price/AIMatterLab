import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ProjectSkills} from '../../agent/skills/project-skills.mjs';
import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {localSkills} from '../../agent/skills/skills.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
const body='---\nname: local-analysis\ndescription: User project analysis instructions\n---\nUse the selected project data only.\n';

test('5d86f0f8: skill catalog and read return the same owned file identity after restart', t=>{
 const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-historical-skill-receipt-'));
 t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
 return checkGenerated(({string,pick,index})=>{
  const root=path.join(workspace,'cache-'+index);
  const scope={provider:pick(['codex','deepseek','qwen']),threadId:'chat-'+index,projectId:pick([null,'project-'+index]),checkCurrent:()=>true};
  const store=()=>new ProjectSkills({root,current:()=>scope});
  const first=store(),name='skill-'+string('abcdefghijklmnopqrstuvwxyz',4,10),library=pick(['user','current']);
  const contents=body.replace('local-analysis',name)+`Case ${index}.\n`;
  const empty=first.call('project_skill_catalog',{scope:library},scope);
  assert.equal(typeof empty.directory,'string','The catalog includes the selected library directory');
  assert.equal(path.isAbsolute(empty.directory),true,'The actual selected library has an address before the first save');
  const write=first.call('write_project_skill',{scope:library,name,body:contents,expected_sha256:null},scope);
  const restored=store(),catalog=restored.call('project_skill_catalog',{scope:library},scope);
  const read=restored.call('read_project_skill',{scope:library,name},scope);
  const stored=path.join(catalog.directory,name,'SKILL.md');
  assert.equal(empty.directory,catalog.directory);
  assert.deepEqual([write.path,read.path,read.sha256,read.body],[stored,stored,write.sha256,contents]);
  assert.equal(fs.readFileSync(stored,'utf8'),contents);
  assert.deepEqual(catalog.skills.map(row=>[row.name,row.sha256]),[[name,read.sha256]]);
 });
});

test('c113f32d: an ordinary skill search identifies bundled and registered entries separately from owned libraries', t=>{
 const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-historical-skill-identity-'));
 t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
 return checkGenerated(({integer,pick,index})=>{
  const root=path.join(workspace,'case-'+index),publicRoot=path.join(root,'studio skills'),search=path.join(root,'registered');
  const scope={provider:'codex',threadId:'chat-'+index,projectId:pick([null,'project-'+index]),checkCurrent:()=>true};
  const store=new ProjectSkills({root:path.join(root,'owned'),bundledRoot:publicRoot,current:()=>scope});
  const write=(directory,name)=>{
   const file=path.join(directory,name,'SKILL.md');
   fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body.replace('local-analysis',name));
   return file;
  };
  const name='shared-'+integer(2,100),bundled=write(publicRoot,name),registered=write(search,name);
  store.call('write_project_skill',{scope:'user',name,body:body.replace('local-analysis',name),expected_sha256:null},scope);
  store.call('write_project_skill',{scope:'current',name,body:body.replace('local-analysis',name),expected_sha256:null},scope);
  const rows=localSkills(pick([[root,search,publicRoot],[publicRoot,search,root]]),{projectSkills:store,bundledRoot:publicRoot});
  assert.equal(rows.find(row=>row.path===bundled)?.source,'studio');
  assert.equal(rows.find(row=>row.path===registered)?.source,'local registry');
  assert.equal(rows.length,2);
  assert.equal(store.call('read_project_skill',{scope:'current',name},scope).name,name);
 });
});

test('manual skill discovery keeps bundled names separate from personal, project and retired cache directories',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-library-split-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const bundle=path.join(root,'public'),cache=path.join(root,'cache');
 const scope={provider:'deepseek',threadId:'one',projectId:'project-a',checkCurrent:()=>true};
 const store=new ProjectSkills({root:cache,bundledRoot:bundle,current:()=>scope});
 for(const name of [undefined,'analysis_note']){
  assert.throws(()=>store.call('write_project_skill',{scope:'user',name,body,expected_sha256:null},scope),error=>{
   const receipt=JSON.parse(toolFailure(error,{dispatched:true,toolName:'write_project_skill'}).content[0].text);
   return receipt.code==='invalid_input'&&receipt.operation_state==='not_started'&&receipt.next_step.includes('hyphens');
  });
 }
 const same='local-analysis',entry=path.join(bundle,same,'SKILL.md');
 fs.mkdirSync(path.dirname(entry),{recursive:true});
 fs.writeFileSync(entry,body+'Bundled edition.');
 for(const library of ['user','current'])store.call('write_project_skill',{scope:library,name:same,body,expected_sha256:null},scope);
 const roots=[root,store.personalDirectory,store.directory(scope).target,bundle];
 const catalog=()=>localSkills(roots,{projectSkills:store,bundledRoot:bundle});
 assert.deepEqual(catalog().map(s=>[s.name,s.source,s.path]),[[same,'studio',entry]]);
 assert.equal(fs.readFileSync(entry,'utf8'),body+'Bundled edition.');
 for(const invalid of [bundle,path.dirname(bundle),path.join(bundle,'subdir')]){
  assert.throws(()=>store.prepareRoot(invalid),/separate from the built-in/);
 }
 const old=store.root;
 store.root=store.prepareRoot(path.join(root,'new-cache'));store.previousRoots.add(old);
 assert.deepEqual(catalog().map(s=>s.path),[entry]);
 const restored=new ProjectSkills({root:store.root,bundledRoot:bundle,previousRoots:[old],current:()=>scope});
 const alias=path.join(root,'alias');fs.symlinkSync(path.join(old,'user'),alias,process.platform==='win32'?'junction':'dir');
 assert.deepEqual(localSkills([alias,...roots],{projectSkills:restored,bundledRoot:bundle}).map(s=>s.path),[entry]);
 const legacy=new ProjectSkills({root:bundle,bundledRoot:bundle,current:()=>scope});
 assert.equal(legacy.personalDirectory,undefined);
 assert.throws(()=>legacy.call('project_skill_catalog',{scope:'user'},scope),/separate from the built-in/);
 assert.ok(!fs.existsSync(path.join(bundle,'user')));
});

test('editable project prompts link personal and project skills without crossing projects, including after relocation',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-project-prompt-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 let selected={provider:'codex',threadId:'one',projectId:'alpha'};
 const lease=()=>({...selected,checkCurrent:()=>true}),store=new ProjectSkills({root:path.join(temp,'skills'),current:()=>selected});
 const catalog=()=>store.call('project_skill_catalog',{},lease());
 const first=catalog().instructions;
 assert.equal(first.document,'AGENTS.md');assert.ok(first.body.includes('alpha'));
 assert.ok(first.body.includes('scope="resource"'));
 assert.equal(path.resolve(store.root,first.relativePath),path.join(store.directory(lease()).target,'AGENTS.md'));
 const file=path.join(store.directory(lease()).target,'AGENTS.md');
 fs.writeFileSync(file,'# My own project instructions\n');
 for(const scope of ['user','current']){
  const result=store.call('write_project_skill',{scope,name:'local-analysis',body,expected_sha256:null},lease());
  assert.equal(result.instructionsWarning,undefined);
 }
 const instructions=catalog().instructions.body;
 assert.ok(instructions.startsWith('# My own project instructions'));
 for(const relative of ['../user/local-analysis/SKILL.md','./local-analysis/SKILL.md']){
  assert.ok(instructions.includes(']('+relative+')'));assert.equal(fs.readFileSync(path.resolve(path.dirname(file),relative),'utf8'),body);
 }
 assert.equal(store.call('project_skill_catalog',{scope:'user'},lease()).instructions,undefined);
 store.root=store.prepareRoot(path.join(temp,'moved'));assert.equal(catalog().instructions.body,instructions);
 selected={...selected,projectId:'beta'};assert.doesNotMatch(catalog().instructions.body,/My own project|local-analysis/);
 selected={...selected,projectId:null};assert.equal(catalog().instructions,undefined);
});

test('relocation rejects conflicting project prompts and a linked document cannot receive a skill link',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-prompt-conflict-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const scope={provider:'codex',projectId:'alpha',threadId:'a',checkCurrent:()=>true};
 const store=new ProjectSkills({root:path.join(temp,'original'),current:()=>scope}),other=new ProjectSkills({root:path.join(temp,'other'),current:()=>scope});
 const catalog=()=>store.call('project_skill_catalog',{},scope);
 const doc=path.join(store.root,catalog().instructions.relativePath);
 fs.writeFileSync(path.join(other.directory(scope).target,'AGENTS.md'),'Handwritten destination prompt');
 assert.throws(()=>store.prepareRoot(other.root),/Conflicting project AGENTS/);
 fs.unlinkSync(doc);const outside=path.join(temp,'outside');fs.writeFileSync(outside,'Outside');fs.linkSync(outside,doc);
 assert.throws(catalog,/Unsafe/);
 const saved=store.call('write_project_skill',{scope:'user',name:'local-analysis',body,expected_sha256:null},scope);
 assert.equal(saved.body,body);assert.match(saved.instructionsWarning,/Skill saved/);assert.equal(fs.readFileSync(outside,'utf8'),'Outside');
});

test('personal and scoped skills survive cache relocation and conflicting files keep their original revisions',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-skill-cache-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const root=path.join(tmp,'original'),next=path.join(tmp,'moved'),conflict=path.join(tmp,'conflict');
 let current={provider:'deepseek',threadId:'chat-a',projectId:null};
 const lease=()=>({...current,checkCurrent:()=>true});
 const store=new ProjectSkills({root,current:()=>current});
 const args={name:'local-analysis',body,expected_sha256:null};
 const personal=store.call('write_project_skill',{...args,scope:'user'},lease());
 const privateBody=body+'Private to this chat.\n';
 store.call('write_project_skill',{...args,body:privateBody},lease());
 const personalFile=dir=>path.join(dir,'user','local-analysis','SKILL.md');
 const read=(library='current')=>store.call('read_project_skill',{name:args.name,scope:library},lease());
 assert.equal(store.call('project_skill_catalog',{scope:'user'},lease()).directory,path.join(root,'user'));
 assert.equal(personal.path,personalFile(root));
 assert.equal(read().path,path.join(store.call('project_skill_catalog',{},lease()).directory,args.name,'SKILL.md'));
 assert.throws(()=>store.prepareRoot(path.join(root,'inside')),/independent/);
 assert.throws(()=>store.prepareRoot(path.dirname(root)),/independent/);
 const other=new ProjectSkills({root:conflict,current:()=>current});
 other.call('write_project_skill',{...args,scope:'user',body:body+'Different.\n'},lease());
 assert.throws(()=>store.prepareRoot(conflict),/Conflicting/);
 assert.equal(store.root,root);
 assert.equal(fs.readFileSync(personalFile(conflict),'utf8'),body+'Different.\n');
 assert.equal(store.prepareRoot(next),next);
 assert.equal(store.prepareRoot(next),next,'same files can be retried');
 assert.equal(store.root,root,'only the settings transaction commits the new location');
 assert.equal(fs.readFileSync(personalFile(root),'utf8'),body);
 store.root=next;
 assert.equal(read().body,privateBody);
 assert.equal(read('user').sha256,personal.sha256);
 assert.equal(read('user').path,personalFile(next));
 assert.equal(store.call('project_skill_catalog',{scope:'user'},lease()).directory,path.join(next,'user'));
 current={provider:'codex',threadId:'chat-b',projectId:'another-project'};
 assert.equal(read('user').body,body);
 assert.deepEqual(store.call('project_skill_catalog',{},lease()).skills,[]);
 assert.throws(()=>store.call('write_project_skill',{...args,scope:'user',expected_sha256:'wrong'},lease()),/revision/);
 assert.throws(()=>store.call('read_project_skill',{name:args.name,scope:'user'},{...lease(),checkCurrent:()=>false}),/changed/);
 store.call('write_project_skill',{...args,scope:'user',body:body+'Updated.\n',expected_sha256:personal.sha256},lease());
 assert.equal(fs.readFileSync(personalFile(next),'utf8'),body+'Updated.\n');
 assert.equal(fs.readFileSync(personalFile(root),'utf8'),body);
});
test('real provider MCP writes, refreshes, reloads and isolates project skills without worker or terminal grant',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-project-skills-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));let current={provider:'codex',threadId:'chat-a',projectId:'project-a',taskId:null,environmentId:null,inputRoot:null};let store=new ProjectSkills({root:path.join(root,'config','project-skills'),current:()=>current});
 const server=new TerminalMcp({terminal:{tools:()=>[],callTool:()=>{throw Error('No shell grant');}},projectSkills:store});await server.start();t.after(()=>server.close());
 async function bind(){server.bindProviderContext('codex',Object.fromEntries(['threadId','projectId','taskId','environmentId','inputRoot'].map(k=>[k,current[k]])));return server.providerConnection('codex');}let connection=await bind();
 async function rpc(method,params){const r=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});assert.equal(r.status,200);return (await r.json()).result;}
 async function call(name,args={}){const result=await rpc('tools/call',{name,arguments:args});assert.equal(result.isError,false,JSON.stringify(result));return JSON.parse(result.content[0].text);}
 assert.deepEqual((await rpc('tools/list')).tools.map(x=>x.name),['project_skill_catalog','read_project_skill','write_project_skill']);assert.deepEqual((await call('project_skill_catalog')).skills,[]);
 const saved=await call('write_project_skill',{name:'local-analysis',body,expected_sha256:null});assert.equal(saved.body,body);assert.equal((await call('project_skill_catalog')).skills[0].sha256,saved.sha256);assert.equal((await call('read_project_skill',{name:'local-analysis'})).body,body);
 store=new ProjectSkills({root:path.join(root,'config','project-skills'),current:()=>current});server.projectSkills=store;assert.equal((await call('read_project_skill',{name:'local-analysis'})).body,body);
 const updated=await call('write_project_skill',{name:'local-analysis',body:body+'Refreshed instructions.\n',expected_sha256:saved.sha256});assert.notEqual(updated.sha256,saved.sha256);
 let failure=await rpc('tools/call',{name:'write_project_skill',arguments:{name:'local-analysis',body,expected_sha256:saved.sha256}});assert.equal(failure.isError,true);
 current={...current,threadId:'chat-b',projectId:'project-b'};connection=await bind();assert.deepEqual((await call('project_skill_catalog')).skills,[]);
 for(const name of ['../escape','C:\\credentials','../../project-a']){failure=await rpc('tools/call',{name:'read_project_skill',arguments:{name}});assert.equal(failure.isError,true);}
 current={...current,threadId:'chat-c',projectId:'project-a'};connection=await bind();assert.equal((await call('read_project_skill',{name:'local-analysis'})).body,updated.body);
 const scope={...current,checkCurrent:()=>true};assert.throws(()=>store.call('project_skill_catalog',{project_id:'project-b'},scope),/arguments/);assert.throws(()=>store.call('project_skill_catalog',{}, {...scope,threadId:'stale'}),/changed/);
 const file=path.join(store.directory(scope).target,'local-analysis','SKILL.md');fs.linkSync(file,path.join(root,'outside.md'));assert.throws(()=>store.call('read_project_skill',{name:'local-analysis'},scope),/Unsafe/);
});

test('worker proxy registers the same desktop tools for model providers without remote resource permission',async t=>{
 const {WorkerClient}=await import('../../agent/tools/worker-client.mjs');const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-worker-skills-'));const worker=new WorkerClient();worker.identity={kind:'ssh',version:3,connectionId:'fixture'};worker.connection={tokens:{mcp:'fixture-base'},transport:'fixture'};worker.setResourceUseGuard(()=>false);worker.setAuthoringGuard({before(){throw Error('Remote scientific access denied');}});
 let current;worker.setProjectSkills(new ProjectSkills({root,current:()=>current}));await worker.exposeTools({});t.after(()=>{worker.close();fs.rmSync(root,{recursive:true,force:true});});
 for(const provider of ['codex','kimi','qwen','deepseek','compatible']){current={provider,threadId:'chat',projectId:'owned-project',taskId:null,environmentId:null,inputRoot:null};worker.bindProviderContext(provider,Object.fromEntries(['threadId','projectId','taskId','environmentId','inputRoot'].map(k=>[k,current[k]])));const connection=worker.providerConnection(provider);const result=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'project_skill_catalog',arguments:{}}})});assert.equal(result.status,200);assert.equal((await result.json()).result.isError,false);}
});

test('real junction escape is rejected and unbound conversations remain isolated',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-skill-boundary-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));let current={provider:'codex',threadId:'one',projectId:null};const store=new ProjectSkills({root:path.join(root,'owned'),current:()=>current});let scope={...current,checkCurrent:()=>true};store.call('write_project_skill',{name:'local-analysis',body,expected_sha256:null},scope);current={...current,threadId:'two'};scope={...current,checkCurrent:()=>true};assert.deepEqual(store.call('project_skill_catalog',{},scope).skills,[]);const outside=path.join(root,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'SKILL.md'),'PRIVATE');fs.symlinkSync(outside,path.join(store.directory(scope).target,'escape'),process.platform==='win32'?'junction':'dir');assert.throws(()=>store.call('read_project_skill',{name:'escape'},scope),/Unsafe/);assert.equal(fs.readFileSync(path.join(outside,'SKILL.md'),'utf8'),'PRIVATE');
});

test('failed new saves and interrupted legacy folders do not poison discovery',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-skill-recovery-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const current={provider:'codex',threadId:'chat',projectId:'project'};
 const scope={...current,checkCurrent:()=>true};
 const store=new ProjectSkills({root,current:()=>current});
 const target=store.directory(scope).target;
 assert.throws(()=>store.call('write_project_skill',{name:'local-analysis',body,expected_sha256:'a'.repeat(64)},scope),/revision/);
 assert.equal(fs.existsSync(path.join(target,'local-analysis')),false);
 fs.mkdirSync(path.join(target,'interrupted'));
 store.call('write_project_skill',{name:'local-analysis',body,expected_sha256:null},scope);
 assert.deepEqual(store.call('project_skill_catalog',{},scope).skills.map(entry=>entry.name),['local-analysis']);
 const repaired=body.replace('name: local-analysis','name: interrupted');
 store.call('write_project_skill',{name:'interrupted',body:repaired,expected_sha256:null},scope);
 assert.equal(store.call('project_skill_catalog',{},scope).skills.length,2);
});

test('2604b233: discovery ignores interrupted skill folders and a retry publishes only the requested skill',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-generated-skill-recovery-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return checkGenerated(({integer,pick,index})=>{
  const current={provider:pick(['codex','kimi','compatible']),threadId:`chat-${index}`,projectId:`project-${index}`};
  const scope={...current,checkCurrent:()=>true},store=new ProjectSkills({root,current:()=>current});
  const target=store.directory(scope).target,files=Array.from({length:integer(1,6)},(_,i)=>`draft-${i}`);
  for(const name of files)fs.mkdirSync(path.join(target,name));
  const selected=pick(files),selectedBody=body.replace('name: local-analysis',`name: ${selected}`)+`恢复 ${index}\n`;
  const catalog=()=>store.call('project_skill_catalog',{},scope).skills.map(item=>item.name);
  assert.deepEqual(catalog(),[]);
  assert.throws(()=>store.call('write_project_skill',{name:selected,body:selectedBody,expected_sha256:'f'.repeat(64)},scope),/revision/);
  assert.deepEqual(catalog(),[]);
  store.call('write_project_skill',{name:selected,body:selectedBody,expected_sha256:null},scope);
  assert.deepEqual(catalog(),[selected]);
  assert.equal(fs.readFileSync(path.join(target,selected,'SKILL.md'),'utf8'),selectedBody);
  assert.deepEqual(fs.readdirSync(target,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort(),files.sort());
 });
});

test('metadata comes only from opening frontmatter and target name must agree',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-skill-metadata-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const current={provider:'codex',threadId:'chat',projectId:'project'};
 const scope={...current,checkCurrent:()=>true};
 const store=new ProjectSkills({root,current:()=>current});
 for(const invalid of [
  '---\nname: local-analysis\n---\ndescription: forged in body\n',
  '---\ndescription: valid description\n---\nname: local-analysis\n',
  'prefix\n'+body,
  body.replace('name: local-analysis','name: wrong'),
  body.replace('name: local-analysis','name: local-analysis\nname: local-analysis'),
 ]) assert.throws(()=>store.call('write_project_skill',{name:'local-analysis',body:invalid,expected_sha256:null},scope),/frontmatter/);
 assert.deepEqual(store.call('project_skill_catalog',{},scope).skills,[]);
 store.call('write_project_skill',{name:'local-analysis',body:body+'description: BODY SPOOF\n',expected_sha256:null},scope);
 assert.equal(store.call('project_skill_catalog',{},scope).skills[0].description,'User project analysis instructions');
});

test('user tool definition round-trips with structured metadata in the Markdown body',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-onboarded-tool-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const scope={provider:'codex',threadId:'chat',projectId:'project',checkCurrent:()=>true};
 const store=new ProjectSkills({root,current:()=>scope});
 const name='onboarded-tool-demo';
 const description='Definition for the example structure analysis tool';
 const definition=[
  '---',
  'name: '+name,
  'description: '+description,
  '---',
  '',
  '# Example structure analysis tool',
  '',
  '```yaml',
  'tool_id: demo',
  'io_contract:',
  '  inputs: {structure: xyz}',
  '  outputs: {report: json}',
  'runtime_requirements: {interpreter: Python 3.11}',
  'minimal_test_ref: tests/cases/example.json',
  'source_ref: https://example.com/demo-analysis.git@'+'a'.repeat(40),
  'package_id: demo',
  'package_version: 1.0.0',
  'manifest_sha256: '+'b'.repeat(64),
  'status: definition_only_not_target_tested',
  '```',
  '',
 ].join('\n');
 const saved=store.call('write_project_skill',{scope:'user',name,body:definition,expected_sha256:null},scope);
 const read=store.call('read_project_skill',{scope:'user',name},scope);
 assert.equal(read.scope,'user');
 assert.equal(read.path,path.join(root,'user',name,'SKILL.md'));
 assert.equal(read.body,definition);
 assert.equal(read.sha256,saved.sha256);
 assert.deepEqual(store.call('project_skill_catalog',{scope:'user'},scope).skills,[{name,description,sha256:saved.sha256}]);
});

test('all five providers can discover and read project skills in ordinary chat without worker or shell',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-skill-chat-'));
 let current;
 const store=new ProjectSkills({root,current:()=>current});
 const server=new TerminalMcp({terminal:{tools:()=>[],callTool(){throw Error('No shell');}},projectSkills:store});
 await server.start();
 t.after(()=>{server.close();fs.rmSync(root,{recursive:true,force:true});});
 for(const provider of ['codex','kimi','qwen','deepseek','compatible']){
  current={provider,threadId:'chat-'+provider,projectId:'same-project',taskId:null,environmentId:null,inputRoot:null};
  server.bindProviderContext(provider,Object.fromEntries(['threadId','projectId','taskId','environmentId','inputRoot'].map(key=>[key,current[key]])));
  const connection=server.providerConnection(provider);
  const rpc=async(method,params)=>{
   const response=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   assert.equal(response.status,200);
   return (await response.json()).result;
  };
  const inventory=await rpc('tools/list');
  assert.deepEqual(inventory.tools.map(tool=>tool.name),store.tools().map(tool=>tool.name));
  if(provider==='codex')assert.equal((await rpc('tools/call',{name:'write_project_skill',arguments:{name:'local-analysis',body,expected_sha256:null}})).isError,false);
  const read=await rpc('tools/call',{name:'read_project_skill',arguments:{name:'local-analysis'}});
  assert.equal(JSON.parse(read.content[0].text).body,body);
 }
});
