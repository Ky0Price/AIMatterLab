import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {requestClusterActionFromSource,requestClusterDetailFromSource,workerObservationEvidence} from '../../backend/main/compute/worker-service-version.mjs';
import {editRunScience,projectRunScience} from '../../frontend/features/runs/run-scientific-snapshot.mjs';
import {assertClusterChild,assertNativeClusterChild,canCancelExplicitly,canPatchClusterOperand,canReviseIndependent,canSubmitIndependently,clusterModuleConfigReason,clusterOperandCapability,clusterOperandPatch,clusterScientificContext,verifyClusterInput} from '../../frontend/features/cluster/cluster-run-review.ts';

const hash=value=>createHash('sha256').update(value).digest('hex');
const text='\uFEFFtype 2 1 8 # comment\r\ncutoff 6 4\n';
const asset={name:'nep.in',sha256:hash(text),size:Buffer.byteLength(text),source:'/authorized/nep.in'};
const parent={id:'parent',engine:'nep.train',kind:'cluster-run',project_id:'project',cluster_id:'cluster',directory:'/instance/parent',
 action_revision:4,status:'ready',snapshots:[asset],inputs:{[asset.name]:asset.source},script:'# reviewed'};
const receipt={...asset,run_id:parent.id,action_revision:4,revision_edit_schema:1,editable:false,preview_available:true,text};

test('scoped cluster snapshot reads cannot follow a different source or migration lookup',async()=>{
 const calls=[],reply=Promise.withResolvers(),other='b'.repeat(64);
 const worker={identity:{distribution:'fixture',root:'/original'},connectionTarget:{port:8767},connection:{health:{root:'/original'}},connectionEpoch:1,
  request:(...args)=>{calls.push(args);return reply.promise;}};
 const {sourceId}=workerObservationEvidence(worker);
 const data={run_id:parent.id,name:asset.name},read=(id,input=data)=>requestClusterDetailFromSource(worker,'POST','/api/cluster/input',input,id,
  {catalog:{get(){assert.fail('must not follow migration')}}});
 await assert.rejects(read(other),/cluster_source_changed/);
 await assert.rejects(read(sourceId,{...data,path:'/not-allowed'}),/Invalid scoped/);
 await assert.rejects(read(sourceId,{...data,run_id:'migrated-'+'a'.repeat(64)}),/Invalid scoped/);
 assert.deepEqual(calls,[]);
 const pending=read(sourceId);
 ++worker.connectionEpoch;
 reply.resolve(receipt);
 await assert.rejects(pending,/cluster_source_changed/);
 assert.deepEqual(calls,[['POST','/api/cluster/input',data]]);
});

test('native revise requires its operation capability, without gating old service normal revision or submit',async()=>{
 const calls=[],worker={identity:{distribution:'fixture',root:'/original'},connectionTarget:{port:8767},
  connection:{health:{root:'/original',version:'older'}},connectionEpoch:1,request:async(...args)=>{calls.push(args);return {id:'fixture'};}};
 const {sourceId}=workerObservationEvidence(worker),request=(route,changes,source=sourceId)=>requestClusterActionFromSource(worker,'POST','/api/cluster/'+route,
  {run_id:parent.id,...changes&&{changes}},source);
 const changes={input_patch:{name:asset.name}};
 await assert.rejects(request('revise',changes),/cluster_native_revision_unsupported/);
 assert.equal(calls.length,0);
 await request('revise',{name:'Revision'});
 await request('submit'); // Synthetic request only; no scheduler or worker.
 assert.deepEqual(calls.map(call=>call[1]),['/api/cluster/revise','/api/cluster/submit']);
 worker.connection.health.cluster_input_revision_schema=1;
 await assert.rejects(request('revise',changes,'c'.repeat(64)),/cluster_source_changed/);
 await request('revise',changes);
 const expanded={input_patch:{name:asset.name,schema:2}};
 await assert.rejects(request('revise',expanded),/cluster_native_revision_unsupported/);
 assert.equal(calls.length,3);
 worker.connection.health.cluster_input_revision_schema=2;
 await request('revise',changes);
 await request('revise',expanded);
 await assert.rejects(request('revise',{input_patch:{name:asset.name,schema:3}}),/cluster_native_revision_unsupported/);
 worker.connection.health.cluster_input_revision_schema=3;
 await assert.rejects(request('revise',expanded),/cluster_native_revision_unsupported/);
 assert.equal(calls.length,5);
});

test('read-only preview survives unknown or disagreeing advertised native capability',async()=>{
 const reply={...receipt,revision_edit_schema:2,revision_source_pin:'test-pin'};
 const worker={identity:{distribution:'fixture',root:'/original'},connectionTarget:{port:8767},connection:{health:{root:'/original'}},
  connectionEpoch:1,request:async()=>reply};
 const input=()=>requestClusterDetailFromSource(worker,'POST','/api/cluster/input',{run_id:parent.id,name:asset.name},workerObservationEvidence(worker).sourceId);
 for(const capability of [undefined,1,3]){
  worker.connection.health.cluster_input_revision_schema=capability;
  const read=await input();
  assert.equal(read.revision_edit_schema,undefined);
  assert.deepEqual(await verifyClusterInput(parent,asset,read),{status:'ready',text});
 }
 worker.connection.health.cluster_input_revision_schema=2;
 assert.deepEqual(await input(),reply);
});

test('immutable byte verification rejects empty, misbound, normalized and late-revision receipts',async()=>{
 assert.deepEqual(await verifyClusterInput(parent,asset,receipt),{status:'ready',text});
 for(const invalid of [null,{...receipt,run_id:'sibling'},{...receipt,action_revision:5},{...receipt,name:'elsewhere/nep.in'},
  {...receipt,text:text.replace('\r\n','\n')},{...receipt,editable:true},{...receipt,sha256:'c'.repeat(64)}]){
  assert.notEqual((await verifyClusterInput(parent,asset,invalid)).status,'ready');
 }
 const child={...parent,id:'child',directory:'/instance/child',revision_of:parent.id,status:'draft'};
 assert.doesNotThrow(()=>assertClusterChild(parent,child));
 for(const invalid of [null,parent,{...child,revision_of:'sibling'},{...child,project_id:'another'},{...child,job_id:'123'},{...child,submit_attempted:true}])
  assert.throws(()=>assertClusterChild(parent,invalid),/mismatch/);
});

const pin='bd719b98f1608e25477c63238c1f42d9a63d3bd1';
const detail='a3da7ddd2109e197be81909242be9d20c618a7b39f2a3825918237a923c0cb1b';
const environment=(key,revision=pin,extra={})=>({executables:{[key]:'/original/bin/'+key},native_input_parsers:{
 [key]:{package:'gpu-sampling',executable:'/original/bin/'+key,revision,...extra}}});
const sourceOf=(name,text)=>({name,text,path:`/instance/parent/simulation/${name}`,id:'exact-observation',sha256:hash(text),size:Buffer.byteLength(text)});
const projection=(run,source,capability)=>projectRunScience({engine:run.engine,context:clusterScientificContext(run),parameters:run.parameters??{},
 fields:[],inputs:[{name:source.name,path:source.path}],source,readOnly:!capability,localGpumdMirrors:true,
 allowNative:binding=>!!capability&&canPatchClusterOperand(binding,capability)});
const rows=view=>view.projection.sections.flatMap(section=>section.rows);

test('pinned MD projection builds exact wire operands and never retargets inherited or sibling stages',async()=>{
 const mttk='ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 200';
 const native=`time_step 1\r\nvelocity 233 seed 17\r\n${mttk} # keep 290 4 200\r\ndump_xyz -1 0 200 traj.xyz force\r\ndump_exyz 100 1\r\ndump_thermo 100\r\ndump_restart 100\r\nrun 10\r\nrun 6\r\n${mttk}\r\nrun 7\r\n`;
 const source=sourceOf('run.in',native),{name,sha256,size}=source;
 const run={...parent,engine:'gpumd.md',cluster:{environment:environment('gpumd')},parameters:{},snapshots:[{name,sha256,size}]};
 const mdRead={...receipt,name,sha256,size,text:native,revision_edit_schema:2,revision_source_pin:pin};
 assert.equal((await verifyClusterInput(run,source,mdRead)).status,'ready');
 assert.equal(clusterOperandCapability(run,mdRead),2);
 assert.equal(clusterOperandCapability(run,{...mdRead,run_id:'sibling'}),undefined);
 assert.equal(clusterOperandCapability(run,{...mdRead,sha256:'f'.repeat(64)}),undefined);
 assert.equal(clusterOperandCapability({...run,snapshots:[run.snapshots[0],run.snapshots[0]]},mdRead),undefined);
 assert.equal(clusterOperandCapability(run,{...mdRead,revision_source_pin:'other'}),undefined);
 const view=projection(run,source,2),get=(id,stage=1)=>rows(view).find(row=>row.id===id&&row.stage===stage);
 const temps=get('temperature');
 assert(!temps.edit&&temps.slots.every(slot=>slot.edit));
 const changes=[
  [temps.slots[1],3,4,'290','295',native.replace('temp 260 290','temp 260 295'),[1,2]],
  [get('pressure').slots.find(slot=>slot.id==='y-end'),3,10,'4','5',native.replace('y 3 4','y 3 5'),[1,2]],
  [get('pperiod'),3,14,'200','210',native.replace('pperiod 200','pperiod 210'),[1,2]],
  [get('trajectory'),4,3,'200','125',native.replace('-1 0 200','-1 0 125'),[1]],
  [rows(view).find(row=>row.command==='dump_exyz'),5,1,'100','50',native.replace('dump_exyz 100','dump_exyz 50'),[1]],
  [get('velocity-initialization'),2,1,'233','240',native.replace('velocity 233','velocity 240'),[1]],
 ];
 for(const [row,line,index,old,value,expected,affected] of changes){
  const binding=view.bindings.get(row.edit.key);
  assert.deepEqual(row.edit.affectedStages,affected);
  assert.deepEqual(clusterOperandPatch(source,binding,value,2),{schema:2,name,sha256,line,command:row.command,operands:[{index,old}],value});
  assert.equal(editRunScience(native,view.bindings,row.edit.key,value),expected);
  assert.throws(()=>clusterOperandPatch(source,binding,value,1),/unavailable/);
 }
 assert(get('pperiod').advanced);
 assert.throws(()=>editRunScience(native,view.bindings,get('pperiod').edit.key,'199'),{code:'scientific_edit_invalid_value'});
 assert.equal(get('temperature',3).slots[1].source.line,10);
 assert.deepEqual(get('pressure',3).slots[3].edit.affectedStages,[3]);
 assert(!get('ensemble').edit);
 const equal=sourceOf('run.in',native.replace('260 290','260 260'));
 const noScalar=projection(run,equal,2);
 assert(rows(noScalar).find(row=>row.id==='temperature').slots.every(slot=>slot.edit));
 assert.equal(clusterOperandCapability(run,{...mdRead,revision_edit_schema:1}),1);
 const legacy=projection({...run,cluster:{}},source,1);
 assert(rows(legacy).find(row=>row.id==='run-steps').edit);
 assert(rows(legacy).find(row=>row.id==='temperature').slots.every(slot=>!slot.edit));
 for(const later of [{cluster:{environment:environment('gpumd','other')}},
  {cluster:{environment:environment('gpumd',pin,{package:'impostor'})}},
  {queue_target_snapshot:{environment:environment('gpumd','different-queue')}}]){
  assert.equal(projection({...run,...later},source,2).projection.supported,false);
  assert.equal(clusterOperandCapability({...run,...later},mdRead),undefined);
 }
});

test('schema 2 worker route joins the observed MD bytes to the exact independently read child',async()=>{
 const source=sourceOf('run.in','ensemble npt_mttk temp 260 290 x 1 2 y 3 4 pperiod 200 # retained\r\nrun 5\r\n');
 const {name,sha256,size,text}=source;
 const original={...parent,engine:'gpumd.md',cluster:{environment:environment('gpumd')},parameters:{},snapshots:[{name,sha256,size}],inputs:{[name]:source.path}};
 const hint={revision_edit_schema:2,revision_source_pin:pin,editable:false,preview_available:true};
 const next=text.replace('260 290','260 295');
 const revisedAsset={name,sha256:hash(next),size:Buffer.byteLength(next),source:'/instance/child/simulation/run.in',source_kind:'local'};
 const child={...original,id:'child',action_revision:0,revision_of:original.id,directory:'/instance/child',status:'draft',snapshots:[revisedAsset]};
 const calls=[],worker={identity:{distribution:'fixture',root:'/original'},connectionTarget:{port:8767},
  connection:{health:{root:'/original',cluster_input_revision_schema:2}},connectionEpoch:4,request:async(_method,route,data)=>{
   calls.push([route,data.run_id]);
   if(route==='/api/cluster/input')return data.run_id===original.id?
    {...hint,run_id:original.id,action_revision:4,name,sha256,size,text}:
    {...hint,...revisedAsset,run_id:child.id,action_revision:0,text:next};
   assert.equal(route,'/api/cluster/revise');
   assert.equal(data.run_id,original.id);
   assert.equal(data.expected_revision,4);
   assert.deepEqual(data.changes.input_patch,{schema:2,name,sha256,line:1,command:'ensemble',operands:[{index:4,old:'290'}],value:'295'});
   return child;
  }};
 const {sourceId}=workerObservationEvidence(worker);
 const read=id=>requestClusterDetailFromSource(worker,'POST','/api/cluster/input',{run_id:id,name},sourceId);
 const preview=await read(original.id),verified=await verifyClusterInput(original,source,preview);
 assert.equal(verified.status,'ready');
 const schema=clusterOperandCapability(original,preview),view=projection(original,{...source,text:verified.text},schema);
 const end=rows(view).find(row=>row.id==='temperature').slots[1];
 assert.equal(editRunScience(text,view.bindings,end.edit.key,'295'),next);
 const input_patch=clusterOperandPatch(source,view.bindings.get(end.edit.key),'295',schema);
 const result=await requestClusterActionFromSource(worker,'POST','/api/cluster/revise',
  {run_id:original.id,expected_revision:4,changes:{input_patch,idempotency_key:'fixture-not-dispatched'}},sourceId);
 assertClusterChild(original,result);
 assertNativeClusterChild(original,result,name);
 const fresh=await read(result.id);
 assert.deepEqual(await verifyClusterInput(result,revisedAsset,fresh),{status:'ready',text:next});
 assert.equal((await verifyClusterInput(result,revisedAsset,{...fresh,run_id:original.id})).status,'conflict');
 assert.deepEqual(calls,[['/api/cluster/input','parent'],['/api/cluster/revise','parent'],['/api/cluster/input','child']]);
});

test('only the registered NEP detail dialect and an explicit uniquely omitted weight produce expanded patches',()=>{
 const oldPin='ecde6b56aca6363635131fd9c226de17e9a5df55';
 const native='\uFEFFtype 2 H O\r\nn_max 2  2 # order\r\nbasis_size 3 4\r\n# comment';
 const run={...parent,cluster:{environment:environment('nep',oldPin,{parser_sha256:detail})}};
 const source=sourceOf('nep.in',native),view=projection(run,source,2);
 const byId=id=>rows(view).find(row=>row.id===id),order=byId('n_max');
 assert(order.advanced);
 assert.equal(byId('basis').source.line,3);
 assert.equal(editRunScience(native,view.bindings,order.slots[1].edit.key,'3'),native.replace('2  2','2  3'));
 assert.deepEqual(byId('loss-weights').slots.map(slot=>[slot.status,slot.value]),[['omitted',0],['omitted',0],['omitted',0]]);
 const force=byId('loss-weights').slots[1];
 assert.deepEqual(clusterOperandPatch(source,view.bindings.get(force.edit.key),'0.25',2),
  {schema:2,name:'nep.in',sha256:source.sha256,line:4,command:'lambda_f',operands:[],value:'0.25'});
 assert.equal(editRunScience(native,view.bindings,force.edit.key,'0.25'),native+'\r\nlambda_f 0.25');
 const ambiguous=projection(run,sourceOf('nep.in',native+'\r\nlambda_e 1\r\nlambda_e 2'),2);
 assert.equal(rows(ambiguous).find(row=>row.id==='loss-weights').slots[0].status,'unknown');
 assert(!rows(ambiguous).find(row=>row.id==='loss-weights').slots[0].edit);
 const release=projection({...run,cluster:{environment:environment('nep')}},source,2);
 assert(!rows(release).some(row=>row.id==='n_max'));
 assert(release.projection.nativeDetails.some(row=>row.command==='n_max'&&row.source.line===2));
});

test('module evidence comes from the original directive, not a same-basename attachment',()=>{
 const run={...parent,engine:'gpumd.sampling',cluster:{environment:environment('gpu-sampling')}};
 const enabled=projection(run,sourceOf('run.in','OPES bias.pt selected.yaml\nrun 10'),2);
 const module=rows(enabled).find(row=>row.id==='module'), config=module.slots.find(slot=>slot.id==='config');
 assert.equal(module.status,'configured');
 assert.deepEqual([config.value,config.source.line,config.source.operand,config.edit],['selected.yaml',1,2,undefined]);
 assert.equal(clusterModuleConfigReason(config.value,[{name:'other.yaml',path:'/unrelated/selected.yaml'}]),'unbound');
 assert.equal(clusterModuleConfigReason(config.value,[{name:config.value},{name:config.value}]),'ambiguous');
 assert.equal(clusterModuleConfigReason(config.value,[{name:config.value}]),'incomplete');
 assert.equal(rows(projection(run,sourceOf('run.in','run 10 # selected.yaml'),2)).find(row=>row.id==='module').status,'not-configured');
});

test('native readback rejects changed non-target snapshot bytes or input identity',()=>{
 const other={...asset,name:'train.xyz',sha256:'a'.repeat(64),source:'/authorized/train.xyz'};
 const original={...parent,snapshots:[asset,other],local_inputs:{'nep.in':asset.source,'train.xyz':other.source}};
 const child={...original,snapshots:[{...asset,sha256:'b'.repeat(64)},other]};
 assert.doesNotThrow(()=>assertNativeClusterChild(original,child,'nep.in'));
 assert.throws(()=>assertNativeClusterChild(original,{...child,snapshots:[child.snapshots[0],{...other,sha256:'c'.repeat(64)}]},'nep.in'),/mismatch/);
 assert.throws(()=>assertNativeClusterChild(original,{...child,local_inputs:{...original.local_inputs,'train.xyz':'/other/training.xyz'}},'nep.in'),/mismatch/);
});

test('independent ownership distinguishes revising, submitting and explicitly stopping',()=>{
 const row=(changes,revise,submit,cancel)=>{
  const run={...parent,...changes};
  assert.deepEqual([canReviseIndependent(run),canSubmitIndependently(run),canCancelExplicitly(run)],[revise,submit,cancel]);
 };
 row({},true,true,true);
 row({studio_workflow_binding:{schema_version:1}},false,false,true);
 row({studio_workflow_binding:{schema_version:2}},false,false,true);
 row({bound_invocation:{owner:{schema_version:2,execution_id:'exec',snapshot_sha256:'sha'}}},false,false,true);
 row({managed_child:{id:'schedule'}},false,false,false);
 row({bound_invocation:{owner:{kind:'conversation'}}},false,true,true);
});
