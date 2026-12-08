import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {bundledFrontendFsm} from '../../agent/context/user-interface-guide.mjs';
import {frontendFsmCatalog} from '../../contracts/frontend/custom-fsm-catalog.mjs';
import {createFrontendFsmProfile} from '../../desktop/platform/frontend-fsm-profile.mjs';
import {createFrontendFsmTools,frontendFsmToolNames} from '../../agent/tools/frontend-fsm.mjs';
import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';
import {dshToolAllowed} from '../../agent/providers/dsh-policy.mjs';

const baseNodes=['app.home','app.packages','app.runs','ops.resources','chat.history.list','chat.composer.draft'];
const base=(revision='ui-000000000000',nodes=baseNodes)=>({revision,catalog:frontendFsmCatalog(new Set(nodes))});
const putNode={kind:'put-node',node:{id:'user.inbox',label:'My task inbox',position:{x:45,y:-22}}};
const putEdge={kind:'put-edge',edge:{id:'user.to-inbox',from:'app.home',to:'user.inbox',label:'Task inbox'}};
const prompt='Draft a local review of my experiment.\nLeave execution to me.';
const draftEdge={kind:'put-edge',edge:{id:'user.new-task-draft',from:'user.inbox',to:'chat.composer.draft',label:'Prepare review',draft:prompt}};
const putButton={kind:'put-button',button:{id:'builtin.sidebar.runs',placement:'workspace-header',label:'New review',action:{kind:'draft',prompt}}};
const packageButton={kind:'put-button',button:{id:'user.workspace-packages',placement:'sidebar',label:'工作区第三方工具包',action:{kind:'action',id:'extensions'}}};

function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-frontend-customization-'));
 const catalogs=[];
 function connect(){const catalog=new Catalog(directory);catalogs.push(catalog);return catalog;}
 t.after(()=>{
  for(const catalog of catalogs)catalog.db.close();
  fs.rmSync(directory,{recursive:true,force:true});
 });
 return {catalog:connect(),connect};
}

test('user profile saves published overrides and additions atomically, including cross-process revision checks and draft activation',t=>{
 const {catalog,connect}=fixture(t),events=[];
 catalog.put('settings','main',{theme:'dark'});
 catalog.put('worker-binding','last-explicit',{distribution:'Original'});
 const profile=createFrontendFsmProfile({catalog,base:base(),notify:event=>events.push(event)});
 const other=createFrontendFsmProfile({catalog:connect(),base:base()});
 assert.equal(profile.read().previousBaseRevision,null);
 assert.equal(catalog.get('frontend-fsm-overlay','profile'),null);
 const saved=profile.edit({expectedRevision:0,changes:[putEdge,draftEdge,putButton,packageButton,putNode]});
 assert.equal(saved.status,'saved');
 assert.equal(saved.snapshot.revision,1);
 assert.deepEqual(saved.snapshot.issues,[]);
 assert.deepEqual(events,[{revision:1}]);
 assert.equal(other.edit({expectedRevision:0,changes:[{kind:'remove-node',id:'user.inbox'}]}).status,'conflict');
 assert.deepEqual(other.read(),saved.snapshot);
 const activate=(kind,id,from,expectedRevision=1)=>other.activate({expectedRevision,kind,id,...from?{from}:{}});
 assert.deepEqual(activate('edge','user.to-inbox','app.home'),{status:'ready',target:{kind:'navigate',target:'user.inbox'}});
 assert.equal(activate('edge','user.to-inbox','app.runs').reason,'source-changed');
 assert.deepEqual(activate('edge','user.new-task-draft','user.inbox'),{status:'ready',target:{kind:'draft',prompt}});
 assert.deepEqual(activate('button',putButton.button.id),{status:'ready',target:{kind:'draft',prompt}});
 assert.deepEqual(activate('button',packageButton.button.id),{status:'ready',target:{kind:'action',id:'extensions'}});
 assert.equal(activate('button',putButton.button.id,undefined,0).status,'conflict');
 const disabled=profile.edit({expectedRevision:1,changes:[{...putButton,button:{...putButton.button,enabled:false}}]});
 assert.equal(disabled.snapshot.revision,2);
 assert.equal(activate('button',putButton.button.id,undefined,2).reason,'disabled');
 const removed=profile.edit({expectedRevision:2,changes:[{kind:'remove-button',id:putButton.button.id}]});
 assert.deepEqual(removed.snapshot.buttons,[packageButton.button]);
 assert.deepEqual(removed.snapshot.catalog.buttons.find(button=>button.id===putButton.button.id).action,{kind:'action',id:'runs'});
 assert.deepEqual(catalog.get('settings','main'),{theme:'dark'});
 assert.deepEqual(catalog.get('worker-binding','last-explicit'),{distribution:'Original'});
 assert.deepEqual(events,[{revision:1},{revision:2},{revision:3}]);
});

test('official content upgrade retains data, activates compatible customizations and requires an explicit merge to clear review',t=>{
 const {catalog}=fixture(t);
 // Only the prior catalog has the retired top-level tools button. Keep proof
 // that an actual saved override survives the upgrade, without republishing it.
 const legacyBase=base();
 const legacyButton={...putButton.button,id:'builtin.sidebar.tools'};
 legacyBase.catalog.buttons.push({id:legacyButton.id,placement:'sidebar',label:'工具与资源',action:{kind:'action',id:'tools'}});
 const installed=createFrontendFsmProfile({catalog,base:legacyBase});
 const old=installed.edit({expectedRevision:0,changes:[putNode,putEdge,draftEdge,{kind:'put-button',button:legacyButton},packageButton]}).snapshot;
 const upgrade=base('ui-111111111111',baseNodes.filter(value=>value!=='chat.composer.draft'));
 const profile=createFrontendFsmProfile({catalog,base:upgrade});
 const current=profile.read();
 assert.equal(current.previousBaseRevision,old.baseRevision);
 assert.notEqual(current.baseRevision,old.baseRevision);
 assert.equal(current.revision,1);
 assert.deepEqual(current.buttons,old.buttons);
 assert.deepEqual(current.edges,old.edges);
 assert.deepEqual(current.issues.map(issue=>[issue.id,issue.reason]),[
  ['user.new-task-draft','missing-target'],[legacyButton.id,'missing-builtin-button'],[legacyButton.id,'missing-target'],
 ]);
 assert.equal(profile.activate({expectedRevision:1,kind:'edge',id:'user.to-inbox',from:'app.home'}).status,'ready');
 assert.equal(profile.activate({expectedRevision:1,kind:'edge',id:'user.new-task-draft',from:'user.inbox'}).reason,'incompatible');
 assert.equal(profile.activate({expectedRevision:1,kind:'button',id:legacyButton.id}).reason,'incompatible');
 assert.deepEqual(profile.activate({expectedRevision:1,kind:'button',id:packageButton.button.id}),{status:'ready',target:{kind:'action',id:'extensions'}});
 assert.deepEqual(createFrontendFsmProfile({catalog,base:upgrade}).read(),current);
 assert.equal(profile.edit({expectedRevision:1,changes:[{kind:'review-base',baseRevision:old.baseRevision}]}).status,'conflict');
 const repaired=profile.edit({expectedRevision:1,changes:[
  {kind:'put-edge',edge:{id:draftEdge.edge.id,from:'user.inbox',to:'chat.history.list',label:'搜索会话'}},
  {kind:'remove-button',id:legacyButton.id},
  {kind:'put-button',button:{...legacyButton,id:'user.replacement',label:'搜索会话',action:{kind:'action',id:'history'}}},
  {kind:'review-base',baseRevision:current.baseRevision},
 ]}).snapshot;
 assert.equal(repaired.previousBaseRevision,null);
 assert.deepEqual(repaired.issues,[]);
 assert.equal(repaired.revision,2);
 assert.equal(repaired.nodes[0].position.x,45);
 assert.deepEqual(profile.activate({expectedRevision:2,kind:'edge',id:draftEdge.edge.id,from:'user.inbox'}),{status:'ready',target:{kind:'navigate',target:'chat.history.list'}});
 assert.deepEqual(profile.activate({expectedRevision:2,kind:'button',id:'user.replacement'}),{status:'ready',target:{kind:'action',id:'history'}});
 assert.deepEqual(createFrontendFsmProfile({catalog,base:upgrade}).read(),repaired);
 const contentOnly=createFrontendFsmProfile({catalog,base:{...upgrade,revision:'ui-222222222222'}}).read();
 assert.equal(contentOnly.previousBaseRevision,current.baseRevision);
});

test('invalid changes roll back the entire write, while removed endpoints and unsupported schemas preserve user data',t=>{
 const {catalog}=fixture(t),profile=createFrontendFsmProfile({catalog,base:base()});
 assert.throws(()=>profile.edit({expectedRevision:0,changes:[putNode,{kind:'put-button',button:{...putButton.button,action:{kind:'action',id:'submit-run'}}}]}),/missing-action/);
 assert.throws(()=>profile.edit({expectedRevision:0,changes:[{kind:'put-button',button:{...putButton.button,action:{kind:'draft',prompt,autoSend:true}}}]}),/Invalid/);
 assert.throws(()=>profile.edit({expectedRevision:0,changes:[{kind:'put-node',node:{...putNode.node,id:'app.home'}}]}),/Invalid/);
 assert.throws(()=>profile.edit({expectedRevision:0,changes:[{...draftEdge,edge:{...draftEdge.edge,to:'app.runs'}}]}),/must target/);
 assert.throws(()=>profile.edit({expectedRevision:0,changes:[{...putEdge,edge:{...putEdge.edge,from:'chat.composer.draft',to:'app.home'}}]}),/missing-source/);
 assert.equal(profile.read().revision,0);
 assert.equal(catalog.get('frontend-fsm-overlay','profile'),null);
 profile.edit({expectedRevision:0,changes:[putNode,putEdge]});
 const detached=profile.edit({expectedRevision:1,changes:[{kind:'remove-node',id:'user.inbox'}]}).snapshot;
 assert.deepEqual(detached.edges,[putEdge.edge]);
 assert.equal(detached.issues[0].reason,'missing-target');
 assert.deepEqual(profile.edit({expectedRevision:2,changes:[putNode]}).snapshot.issues,[]);
 assert.throws(()=>profile.edit({expectedRevision:3,changes:[{...putButton,button:{...putButton.button,order:1.5}}]}),/display order/);
 assert.equal(profile.read().revision,3);
 const unsupported={schemaVersion:2,revision:9,other:'future format'};
 catalog.put('frontend-fsm-overlay','profile',unsupported);
 assert.throws(()=>profile.edit({expectedRevision:9,changes:[putNode]}),/stored record is preserved/);
 assert.deepEqual(catalog.get('frontend-fsm-overlay','profile'),unsupported);
});

test('an unrecognized editing verb can reach an exact chat confirmation',async()=>{
 const scope={provider:'kimi',threadId:'one',sessionId:'tool-session',checkCurrent:()=>true};
 const edit={expectedRevision:2,changes:[{kind:'remove-node',id:'user.old'}]};
 let accept=false;const seen=[],writes=[];
 const tools=createFrontendFsmTools({profile:()=>({edit:v=>writes.push(v)}),humanTurn:()=>true,
  async requestApproval(owner,details){assert.equal(owner,scope);seen.push(details);return accept;}});
 const turn=text=>tools.recordUserTurn({...scope,method:'turn/start',params:{threadId:scope.threadId,input:[{type:'text',text}]}});
 turn('请将工具栏按钮从右侧拖到左侧。');
 await assert.rejects(tools.call(frontendFsmToolNames.edit,edit,scope),/declined/);
 assert.deepEqual(writes,[]);accept=true;
 await tools.call(frontendFsmToolNames.edit,edit,scope);assert.deepEqual(writes,[edit]);
 turn('只查看工具栏，不要保存。');
 assert.equal((await tools.call(frontendFsmToolNames.edit,edit,scope)).status,'blocked');
 assert.equal(seen.length,2);
});

test('scoped ordinary-chat MCP reads without a worker and edits only on a current delegated human turn',async t=>{
 const {catalog}=fixture(t),profile=createFrontendFsmProfile({catalog,base:base()});
 let live=true;
 const desktopTools=createFrontendFsmTools({profile:()=>profile,humanTurn:()=>live});
 const endpoint=new TerminalMcp({terminal:{tools:()=>[]},desktopTools});
 t.after(()=>endpoint.close());
 await endpoint.start();
 const sessionId='frontend-test-session',threadId='frontend-test-thread',provider='deepseek';
 endpoint.bindProviderContext(provider,{threadId},{sessionId});
 const connection=endpoint.providerConnection(provider,sessionId);
 const request=async(method,params)=>fetch(connection.url+'/mcp',{method:'POST',
  headers:{Authorization:`Bearer ${connection.tokens.mcp}`,'Content-Type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
 const call=async(name,args)=>{
  const response=await request('tools/call',{name,arguments:args});
  assert.equal(response.status,200);
  return JSON.parse((await response.json()).result.content[0].text);
 };
 const user=text=>desktopTools.recordUserTurn({provider,method:'turn/start',params:{threadId,input:[{type:'text',text}]}});
 const edit=()=>call(frontendFsmToolNames.edit,{expectedRevision:0,changes:[putNode,putEdge]});
 const inventory=(await (await request('tools/list',{})).json()).result.tools;
 assert.deepEqual(inventory.map(tool=>tool.name),Object.values(frontendFsmToolNames));
 assert(inventory.every(tool=>dshToolAllowed(tool.name,false)));
 assert.equal((await call(frontendFsmToolNames.read,{})).revision,0);
 assert.equal((await edit()).code,'frontend_customization_delegation_required');
 for(const instruction of ['自定义按钮有哪些？','请查看新增的自定义按钮。','我想了解是否可以在导航栏新增一个按钮。','How can I add a custom sidebar button?',
  'Only show me an example. Do not change the sidebar.', '帮我调整侧栏按钮，但先别保存。',
  '如果我把运行记录放到工作区顶部呢？','如果把搜索会话移到左边，会怎样？','把运行记录放到工作区顶部会有什么影响？',
  '能不能把搜索会话移到左边？','可以把搜索会话移到左边吗？','请说明把运行记录放到工作区顶部是否可行。','How do I move Run records to the workspace header?',
  '请修改运行记录中的状态。']){
  user(instruction);
  assert.equal((await edit()).status,'blocked',instruction);
 }
 for(const readOnly of ['自定义按钮有哪些？','仅查看工作台的自定义按钮，不要修改。','只读已经保存的自定义界面方案。']){
  user(readOnly);
  user('可以');
  assert.equal((await edit()).status,'blocked','A bare acknowledgement of a read-only request is not an edit delegation');
 }
 user('请给工作台侧栏添加一个自定义节点和连线。');
 live=false;
 assert.equal((await edit()).status,'blocked');
 live=true;
 assert.equal((await edit()).status,'saved');
 assert.equal((await edit()).status,'conflict');
 assert.equal((await call(frontendFsmToolNames.read,{})).revision,1);
 user('请先给我的自定义侧栏一个修复方案，暂不保存。');
 const remove=()=>call(frontendFsmToolNames.edit,{expectedRevision:1,changes:[{kind:'remove-edge',id:'user.to-inbox'}]});
 assert.equal((await remove()).status,'blocked');
 user('可以，就按你的方案修复吧。');
 assert.equal((await remove()).status,'saved');
 const runButton={id:'builtin.sidebar.runs',label:'运行记录',placement:'workspace-header',order:-1,action:{kind:'action',id:'runs'}};
 const historyButton={id:'user.conversation-search',label:'搜索会话',placement:'sidebar',action:{kind:'action',id:'history'}};
 user('把运行记录放到工作区顶部');
 const renamed=await call(frontendFsmToolNames.edit,{expectedRevision:2,changes:[{kind:'put-button',button:runButton}]});
 assert.equal(renamed.status,'saved');
 assert.deepEqual(renamed.snapshot.buttons,[runButton]);
 user('请在侧栏添加一个搜索会话按钮');
 const history=await call(frontendFsmToolNames.edit,{expectedRevision:3,changes:[{kind:'put-button',button:historyButton}]});
 assert.equal(history.status,'saved');
 assert.deepEqual(history.snapshot.buttons,[runButton,historyButton]);
 assert.deepEqual(profile.activate({expectedRevision:4,kind:'button',id:historyButton.id}),{status:'ready',target:{kind:'action',id:'history'}});
 for(const instruction of ['将搜索会话按钮放在左侧','给我加一个运行记录按钮','在工作区顶部添加一个运行记录按钮','请帮我把运行记录调到顶部',
  '如果可以，请把运行记录放到工作区顶部。','Move Run records to the workspace header.']){
  user(instruction);
  const result=await call(frontendFsmToolNames.edit,{expectedRevision:4,changes:[putNode]});
  assert.equal(result.status,'saved',instruction);
  assert.equal(result.snapshot.revision,4,'A no-op delegation check may not rewrite the profile');
 }
 endpoint.revokeProvider(provider,sessionId);
 assert.equal((await request('tools/list',{})).status,403);
});

test('desktop reads customizable published identities from the actual bundled frontend guide',()=>{
 const bundled=bundledFrontendFsm();
 assert.match(bundled.revision,/^(?:ui-[a-f0-9]+|\d.*\+[a-f0-9]+)$/);
 assert.equal(bundled.catalog.nodes.find(node=>node.id==='app.home').action,'home');
 assert.equal(bundled.catalog.buttons.find(button=>button.id==='builtin.rail.runs').placement,'rail');
 assert.equal(bundled.catalog.nodes.find(node=>node.id==='app.packages').action,'extensions');
 assert.equal(bundled.catalog.nodes.find(node=>node.id==='chat.history.list').label,'搜索会话');
 assert.deepEqual(bundled.catalog.actions.find(action=>action.id==='history'),{id:'history',label:'搜索会话',labelEn:'Search conversations'});
 assert(!bundled.catalog.actions.some(action=>action.id==='tools'));
 assert(!bundled.catalog.buttons.some(button=>button.id==='builtin.sidebar.tools'||button.id==='builtin.sidebar.history'));
 assert.equal(bundled.catalog.draft.target,'chat.composer.draft');
});
