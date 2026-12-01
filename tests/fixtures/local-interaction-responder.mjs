// Deterministic local examples. No worker, scheduler, model account or engine is started.
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const reject=code=>{throw Error(code);};
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&same(Object.keys(obj).sort(),[...keys].sort());
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s);
const ref=(site,thread)=>site+'/'+thread;
const source=site=>digest('local-regression-origin-'+site);

export function createLocalInteractionExamples(){
 const runs=new Map(),preparations=new Map(),turns=new Map(),receipts=new Map(),links=new Map();
 let submissions=0;
 const tools=createManagedComputeTools({
  resources:{owns:()=>false,resolveService:async(scope,resource)=>{
   const site=scope.site;
   if(resource!=='ssh:'+site)reject('resource_not_acquired');
   return {sourceId:source(site),kind:'ssh',clusterIds:['cluster-'+site],projectInputRoot:'/example/inputs'};
  },serviceRequest:async(scope,op)=>{
   const site=scope.site,owner=ref(site,scope.threadId);
   if(op.expectedSourceId!==source(site)||op.resourceId!=='ssh:'+site||op.target!=='/mcp'||op.method!=='POST'||op.mcp!==true)reject('worker_source_mismatch');
   op.checkCurrent();const {name,arguments:args}=op.data.params;
   let row;
   if(name==='prepare_cluster_run'){
    const spec=args.spec;
    if(!exact(args,['spec'])||!exact(spec,['cluster_id','idempotency_key','engine','inputs','max_seconds','resources','project_id'])||
     spec.cluster_id!=='cluster-'+site||spec.project_id!==scope.projectId||spec.engine!=='gpumd.sampling'||spec.max_seconds!==60||
     !same(spec.inputs,{'model.xyz':'/example/inputs/model.xyz'})||
     !same(spec.resources,{queue:'test',cpus:1,gpus:0,memory_mb:256})||!/^[a-f0-9]{64}$/.test(spec.idempotency_key))reject('example_spec_mismatch');
    const key=owner+'/'+spec.idempotency_key;
    const saved=preparations.get(key);
    if(saved)row=runs.get(saved);
    else{row={id:'r-'+randomUUID(),kind:'cluster-run',owner,project_id:scope.projectId,status:'draft',job_id:null,submissions:0};
     runs.set(row.id,row);preparations.set(key,row.id);}
   }else{
    if(!exact(args,['run_id'])||!['submit_cluster_run','cluster_run_status'].includes(name))reject('unknown_worker_operation');
    row=runs.get(args.run_id);if(row?.owner!==owner)reject('unknown_original_run');
    if(name==='submit_cluster_run'){
     if(row.status!=='draft')reject('already_submitted');
     row.status='queued';row.job_id=String(71000+(++submissions));row.submissions++;
    }
   }
   op.onDispatch();
   const value={id:row.id,kind:row.kind,project_id:row.project_id,status:row.status,job_id:row.job_id,validation:{status:'not_run'}};
   return {status:200,data:{jsonrpc:'2.0',id:op.data.id,result:{content:[{type:'text',text:JSON.stringify(value)}]}}};
  }},
  schedules:{},assertRunIntent:()=>true,
  assertRunSource:({scope,sourceId,runId})=>links.get(JSON.stringify([scope.threadId,sourceId,runId])),
  onRunObserved:({scope,sourceId,runId,kind})=>{links.set(JSON.stringify([scope.threadId,sourceId,runId]),kind);}
 });

 return async function dispatch(request){
  if(!exact(request,['site','thread','method','params'])||!['alpha','beta'].includes(request.site)||!['A','B'].includes(request.thread))reject('invalid_scope');
  const {site,thread,method,params}=request,owner=ref(site,thread),conv='codex:'+thread;
  const scope={site,provider:'codex',threadId:thread,projectId:'project-'+site,checkCurrent:()=>true};
  if(['prepare_compute_run','read_compute_run_status','submit_compute_run'].includes(method)){
   if(method==='prepare_compute_run'&&!id(params?.spec?.idempotency_key))reject('invalid_request_identity');
   return tools.call(method,params,scope);
  }
  if(method==='example.queue'){
   if(!exact(params,[]))reject('unexpected_arguments');
   return {example:true,runs:[...runs.values()].filter(r=>r.owner===owner).map(({id,status,job_id,submissions})=>({id,status,job_id,submissions})),scientific_validation:'not_run'};
  }
  if(method==='agent.rpc'){
   if(!exact(params,['provider','method','params'])||params.provider!=='codex'||params.method!=='turn/start')reject('invalid_adapter_request');
   const input=params.params;
   if(!exact(input,['threadId','clientUserMessageId','input'])||input.threadId!==thread||!id(input.clientUserMessageId)||!Array.isArray(input.input)||input.input.length!==1||!exact(input.input[0],['type','text'])||input.input[0].type!=='text')reject('invalid_turn_input');
   const text=input.input[0].text;
   if(!['Choose the output format','Show the local test status'].includes(text))reject('unmatched_example_prompt');
   const k=owner+'/'+input.clientUserMessageId,old=receipts.get(k);
   if(old){if(old.text!==text)reject('request_identity_conflict');return old.receipt;}
   const question=text==='Choose the output format',turn={id:'t-'+randomUUID(),threadId:thread,status:question?'inProgress':'completed',items:[{id:input.clientUserMessageId,type:'userMessage',text}]};
   if(question)turn.question={id:'q-'+randomUUID(),method:'item/tool/requestUserInput',provider:'codex',params:{threadId:thread,turnId:turn.id,questions:[{id:'format',question:'Which output format?',options:[{label:'CSV'},{label:'JSON'}]}]}};
   else turn.items.push({id:'a-'+turn.id,type:'agentMessage',text:'Local example only. No scientific software ran.'});
   const receipt={turn:{id:turn.id},...(question?{request:turn.question}:{})};
   const history=turns.get(owner)||[];history.push(turn);turns.set(owner,history);receipts.set(k,{text,receipt});return receipt;
  }
  if(method==='agent.respond'){
   if(!exact(params,['provider','threadId','id','result'])||params.provider!=='codex'||params.threadId!==thread||
    !exact(params.result,['answers'])||!exact(params.result.answers,['format'])||!exact(params.result.answers.format,['answers']))reject('invalid_answer');
   const values=params.result.answers.format.answers;
   if(!Array.isArray(values)||values.length!==1||!['CSV','JSON'].includes(values[0]))reject('answer_outside_options');
   const turn=(turns.get(owner)||[]).find(t=>t.question?.id===params.id);
   if(!turn||turn.status!=='inProgress')reject('no_pending_question');
   turn.items.push({id:'a-'+turn.id,type:'agentMessage',text:'Selected '+values[0]});turn.status='completed';return {accepted:true,turnId:turn.id};
  }
  if(method==='conversation.history.page'){
   if(!exact(params,['conversationId'])||params.conversationId!==conv)reject('conversation_mismatch');
   return {conversation:{id:conv,threadId:thread,provider:'codex'},turns:(turns.get(owner)||[]).map(({id,status,items,question})=>({id,status,items,...status==='inProgress'?{request:question}:{}})),before:null,atLatest:true,bookmarks:[]};
  }
  if(method==='task.roadmap.evidence'){
   if(!exact(params,['conversationId','turnId'])||params.conversationId!==conv||thread!=='A'||site!=='alpha'||!['measured','missing'].includes(params.turnId))reject('no_verified_execution_reference');
   const measured=params.turnId==='measured',sha=digest('two sample rows'),producer={step_id:'density',port:'curve',run_id:'example-run'};
   return {taskId:'graph-A',executionId:'graph-'+params.turnId,snapshotSha256:digest(params.turnId),sourceId:source(site),observedAt:1700000000000,readAt:1700000100000,
    nodes:[{id:'density',label:'Density analysis',tool:'example.density',runId:'example-run',jobId:'71000',status:'succeeded',exitCode:0,consumed:[],consumption:'unobserved',calls:[],
     outputs:[{port:'curve',resource:'density.tsv',status:measured?'observed':'missing',...measured?{size:15,path:'/example/density.tsv',sha256:sha}:{}}]}],
    goals:[{resource:'density.tsv',label:'Density samples',status:measured?'failed':'unavailable',artifact:measured?{size:15,sha256:sha,producer}:null,
     checks:[{requirement:'Minimum sample count',status:measured?'failed':'unavailable',...measured?{fact:'samples',op:'ge',expected:4,observed:2}:{}}]}]};
  }
  reject('unknown_public_method');
 };
}
