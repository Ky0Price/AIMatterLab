function fixtureState() {
 const settings={distribution:'Ubuntu',workerRoot:'fixture',workerPort:8767,codexPath:'codex',cwd:'/fixture',skillRoots:[],theme:'dark',language:'zh-CN',agentProvider:'codex'};
 const environment={id:'env',name:'Fixture environment',executables:{python:'/fixture/python'}};
 const project={id:'project',name:'Fixture project',policy:{engines:['pydyn.md'],gpus:[0],max_seconds:3600,max_concurrent:1,input_roots:['/fixture'],environments:['env']}};
 const run={id:'run',name:'Fixture run',engine:'pydyn.md',project_id:'project',environment_id:'env',status:'draft',gpu:0,max_seconds:60,directory:'/fixture/run',validation:{status:'not_run'},created_at:1,updated_at:1,command:[],parameters:{temperature:300},inputs:{'run.py':'/fixture/run.py'}};
 return {settings,environment,project,run,events:[],calls:[],offline:false};
}

function defaultFixtureReply(test,method,data) {
 if(method==='skills.catalog')return [{name:'Fixture public skill',path:'/fixture/skills/public/SKILL.md',description:'Synthetic explicitly selected public skill'}];
 if(method==='state')return {settings:test.settings,threads:[],ssh:[]};
 if(['workflow.list','ssh.existing'].includes(method))return [];
 if(method==='task.create'){
  if(!test.task||data.newWorkflow)test.task={id:'task-'+test.calls.length,provider:data.provider,threadId:data.threadId,parameters:{},artifacts:[],updatedAt:1};
  test.conversation.taskId=test.task.id;
  return test.task;
 }
 if(method==='task.pygas.read')return {taskId:data.taskId,composition:null,graph:null,assets:[],catalog:{schema_version:1,status:'passed',source:{files:{}},catalog:{cv:[],bias:[],switch:[],neighbor:[]}}};
 if(method==='task.read')return test.task;
 if(method==='task.edit'){
  const current=structuredClone(test.task||{id:data.id,parameters:{},updatedAt:1});
  for(const [key,value] of Object.entries(data.changes)){
   const parts=key.split('.');let node=current.parameters;
   for(const part of parts.slice(0,-1))node=node[part]||(node[part]={});
   node[parts.at(-1)]=value;
  }
  current.updatedAt++;test.task=current;return current;
 }
 if(method==='task.execute')return {...test.run,status:'queued'};
 if(method==='settings'){test.settings={...test.settings,...data};return test.settings;}
 if(['agent.connect','agent.tools'].includes(method))return method==='agent.tools'?{status:'ready',count:26}:{tools:{status:'ready',count:26}};
 if(['agent.disconnect','agent.login.cancel'].includes(method))return {};
 if(method==='agent.rpc'){
  if(data.method==='model/list')return {data:[{model:'fixture-model',isDefault:true,supportedReasoningEfforts:[]}]};
  if(data.method==='thread/list')return {data:[]};
  if(data.method==='thread/start')return {thread:{id:'fixture-thread'}};
  if(data.method==='turn/start')return {turn:{id:'fixture-turn'}};
  return {};
 }
 if(method!=='worker.request')throw Error('Unexpected fixture IPC: '+method);
 const {target}=data;
 if(target==='/api/projects')return [test.project];
 if(target==='/api/environments')return [test.environment];
 if(target==='/api/runs')return [test.run];
 if(['/api/assets','/api/gpu','/api/clusters','/api/cluster-runs'].includes(target))return [];
 if(target==='/api/run/status')return test.run;
 if(target==='/api/run/log')return {offset:0,text:''};
 if(target==='/api/cluster/status')return {...test.run,cluster:{scheduler:'slurm'},cluster_id:'cluster',resources:{cpus:1},snapshots:[{name:'run.py'}],script:'# fixture',scientific_validation:{status:'not_run'}};
 if(target==='/api/run/input')return {editable:true,text:'print("fixture")',sha256:'fixture'};
 throw Error('Unexpected fixture route: '+target);
}

export function browserFixtureScript(methods, workspace = false) {
 // Inject a single init script so method overrides and defaults run in the same IPC turn.
 return `(function(workspace, fixtureState, defaultFixtureReply){
 const test=window.__test=fixtureState();
 window.studio={
  onEvent:fn=>{test.events.push(fn);return()=>{test.events=test.events.filter(item=>item!==fn);};},
  invoke:async(method,data)=>{
   test.calls.push({method,data});
   ${methods}
   return defaultFixtureReply(test,method,data);
  },
 };
 })(${JSON.stringify(workspace)},${fixtureState},${defaultFixtureReply});`;
}
