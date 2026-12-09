import assert from 'node:assert/strict';

export const fixtureWorkerIdentity = {kind:'wsl', distribution:'fixture-linux', root:'/worker'};

export function deploymentScopeFixture({environments=[],clusters=[]}) {
 const projects=new Map();
 function request(method,route,data) {
  if(method==='GET'&&route==='/api/environments')return structuredClone(environments);
  if(method==='GET'&&route==='/api/clusters')return structuredClone(clusters);
  if(method==='POST'&&route==='/api/projects'){
   assert.match(data.id,/^workflow-scope-[a-f0-9]{48}$/);
   assert.ok(data.conversation_scope?.owner&&data.conversation_scope?.resource);
   assert.ok(data.policy.input_roots.includes('/worker/projects/'+data.id+'/inputs'));
   if(projects.has(data.id))assert.deepEqual(projects.get(data.id),data);
   else projects.set(data.id,structuredClone(data));
   return structuredClone(projects.get(data.id));
  }
  if(method==='POST'&&route==='/api/desktop/deployment-scope/read'){
   assert.ok(projects.has(data.project_id),'scope must be registered before readback');
   return structuredClone(projects.get(data.project_id));
  }
 }
 return {projects,request};
}

export function withComputeProject(worker,task) {
 const config=task.deployment.config;
 const catalog=deploymentScopeFixture({[config.target==='local'?'environments':'clusters']:[{id:config.targetId}]});
 return {...worker,identity:worker.identity??fixtureWorkerIdentity,connection:worker.connection??{health:{root:'/worker'}},
  request:(method,route,data)=>catalog.request(method,route,data)??worker.request(method,route,data)};
}
