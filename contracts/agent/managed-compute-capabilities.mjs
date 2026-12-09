// Standalone capability description shared by the desktop MCP server and provider projections.
const id={type:'string',minLength:1,maxLength:200};
const finiteInteger=(minimum,maximum)=>({type:'integer',minimum,maximum});
const schema=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,description,inputSchema,readOnlyHint=false)=>({name,description,inputSchema,annotations:{readOnlyHint}});
const runRef={resource_id:id,run_id:id};
const scheduleRef={resource_id:id,schedule_id:id};
const kinds=['poll','action','script','wake_agent'];
const prepareFields={
 name:id,engine:id,activation_id:{type:'string',pattern:'^[a-f0-9]{64}$',description:'Exact verified installation from list_resource_tools for a private.* cluster tool.'},idempotency_key:{type:'string',minLength:1,maxLength:128},
 max_seconds:finiteInteger(1,2147483647),inputs:{type:'object',additionalProperties:{type:'string'},maxProperties:128},
 parameters:{type:'object',additionalProperties:true,maxProperties:256}
};

const billingFields={resource_id:id,cluster_id:id,queue_target_id:id,software:id,task_type:id};
const billingKeys=Object.keys(billingFields);
const serviceTools=[
 tool('read_queue_billing','Read the saved rate and software runtime from the selected resource, estimate the task cost and identify missing facts. The data does not grant another conversation paid access.',schema({...billingFields,
  resources:schema({nodes:finiteInteger(1,2147483647),cpus:finiteInteger(1,2147483647),gpus:finiteInteger(0,2147483647)},[]),user_max_seconds:finiteInteger(1,2147483647)},billingKeys),true),
 tool('record_queue_billing','Save or correct the rate or typical software runtime supplied by the user. Quote the user message as source_text. Values are facts, not permission.',schema({...billingFields,source_text:{type:'string',minLength:1,maxLength:2048},
  rate:schema({amount:{type:'number',minimum:0,maximum:1e12},currency:{type:'string',minLength:3,maxLength:3},unit:{enum:['gpu_hour','cpu_hour','node_hour','job_hour']}},['amount','currency','unit']),expected_seconds:finiteInteger(1,2147483647)},[...billingKeys,'source_text'])),

 tool('inspect_compute_service','Inspect the exact resource leased by this conversation, including in ordinary chat. Use probe_scheduler:true for a requested bounded observation of visible queues. Read project_access and the available target IDs for the conversation. For an unobserved result, use project_access_reason and any project_access_step or project_access_http_status to report what the service could verify. Queue observations and permission to submit have separate receipts.',schema({resource_id:id,probe_scheduler:{type:'boolean'}},['resource_id']),true),
 tool('prepare_compute_run','Prepare an independent job in ordinary chat or a workflow draft on the acquired service. Use the target authorized for this conversation on that worker. Use input paths within its granted input roots.',schema({
  resource_id:id,kind:{enum:['run','cluster-run']},
  spec:schema({...prepareFields,billing_software:id,billing_task_type:id,paid_conditions:{type:'string',minLength:1,maxLength:2048},local_resources:schema({cpus:finiteInteger(1,2147483647),memory_mb:finiteInteger(1,2147483647)},['cpus','memory_mb']),environment_id:id,gpu:finiteInteger(0,65535),cluster_id:id,resources:schema({queue:id,queue_target_id:id,account:id,qos:id,cpus:finiteInteger(1,2147483647),gpus:finiteInteger(0,2147483647),memory_mb:finiteInteger(1,2147483647)},[])},['engine','inputs','idempotency_key'])
 },['resource_id','kind','spec'])),
 tool('read_compute_run_status','Observe one run linked to this conversation or its workflow on the acquired service.',schema(runRef,['resource_id','run_id']),true),
 tool('read_compute_run_log','Read a bounded log from one run linked to this conversation or its workflow on the acquired service.',schema({...runRef,name:{enum:['console.log','queue.out','queue.err']},offset:finiteInteger(0,Number.MAX_SAFE_INTEGER)},['resource_id','run_id','name']),true),
 tool('collect_compute_artifacts','Collect output metadata or selected artifacts from one run linked to this conversation on the acquired service.',schema({...runRef,names:{type:'array',items:id,maxItems:128}},['resource_id','run_id']),true),
 tool('read_compute_artifact','Read an output artifact from one run linked to this conversation on the acquired service.',schema({...runRef,name:id,offset:finiteInteger(0,Number.MAX_SAFE_INTEGER)},['resource_id','run_id','name']),true),
 tool('read_compute_run_input','Read an immutable input snapshot from one run linked to this conversation on the acquired service.',schema({...runRef,name:id},['resource_id','run_id','name']),true),
 tool('resume_compute_run','Create a continuation run for a finished run linked to this conversation on the acquired service.',schema({...runRef,parameters:{type:'object',additionalProperties:true,maxProperties:256}},['resource_id','run_id','parameters'])),
 tool('revise_compute_run','Revise an unsubmitted draft or ready run linked to this conversation on the acquired service.',schema({...runRef,spec:{type:'object',additionalProperties:true,maxProperties:64,description:'Revised run fields (optionally including idempotency_key for idempotent replay).'},edits:{type:'object',additionalProperties:{type:'string'},maxProperties:64}},['resource_id','run_id'])),
 tool('validate_compute_run','Validate one linked immutable run on its original acquired service. AIMatterLab asks for confirmation when the current delegation needs it.',schema(runRef,['resource_id','run_id'])),
 tool('submit_compute_run','Submit one linked draft on its original acquired service. For a new independent job, use the exact draft prepared for this user turn. AIMatterLab asks for confirmation when needed. Observe the original run after an uncertain response.',schema(runRef,['resource_id','run_id'])),
 {...tool('cancel_compute_run','Request cancellation of one linked run on its original acquired service. AIMatterLab asks for confirmation when needed. Read status to confirm the result.',schema(runRef,['resource_id','run_id'])),annotations:{readOnlyHint:false,destructiveHint:true}},
];
const scheduleTools=[
 tool('list_task_schedules','List schedules owned by this conversation or its workflow on the acquired service.',schema({resource_id:id},['resource_id']),true),
 tool('task_schedule_status','Read the status of one schedule owned by this conversation or its workflow.',schema(scheduleRef,['resource_id','schedule_id']),true),
 tool('stop_task_schedule','Stop future occurrences of one schedule owned by this conversation or its workflow.',schema(scheduleRef,['resource_id','schedule_id'])),
 tool('attach_task_schedule','Create or revise a bounded schedule on the acquired service for this conversation or its workflow. Supply an authorized linked run for poll, action and script. A wake_agent schedule wakes this conversation at the requested interval. Expiry is Unix time in seconds.',schema({
  ...runRef,kind:{enum:kinds},key:id,name:id,schedule_id:id,mutation_id:id,expected_revision:finiteInteger(0,Number.MAX_SAFE_INTEGER),interval_seconds:finiteInteger(1,2147483647),max_runs:finiteInteger(1,336),expires_at:finiteInteger(1,253402300799),timeout_seconds:finiteInteger(1,2147483647),
  action:schema({type:{enum:['status','read_log']},name:{enum:['console.log','queue.out','queue.err']},offset:finiteInteger(0,Number.MAX_SAFE_INTEGER)},['type']),
  script:schema({language:{enum:['bash','python']},text:{type:'string',minLength:1,maxLength:65536},resources:schema({cpus:finiteInteger(1,2147483647),gpus:finiteInteger(0,2147483647),memory_mb:finiteInteger(1,2147483647)},[])},['language','text']),
  wake_text:{type:'string',minLength:1,maxLength:2048}
 },['resource_id','kind','mutation_id']))
];
const resourceId={type:'string',minLength:1,maxLength:128};
function resourceTool(name,description,properties,required=[],readOnlyHint=false){
 return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}};
}
const terminalProfiles=Object.freeze({
 list_shared_terminals:{name:'list_compute_terminals',description:'List SSH PTYs acquired by this conversation from published AIMatterLab compute resources.'},
 read_shared_terminal:{name:'read_compute_terminal',description:'Read the acquired conversation PTY using the returned sequence cursor. Scoped command output is in the write_compute_terminal enter receipt.'},
 write_shared_terminal:{name:'write_compute_terminal',description:'Run a delegated command from this conversation’s verified SSH workspace. Stage the batch with type, then send enter once. Read output and exit_code from the enter receipt. A standalone cd persists for the lease. Each batch has a fresh shell, so combine environment setup and execution. Interrupt clears staged input while idle. A protected operation displays the exact batch for desktop approval. Prefer the registered worker for tracked jobs. An explicitly requested independent scheduler job may also use this terminal. Record its scheduler receipt and reconcile an uncertain submission before retry.'},
});
const managedTerminalTools=sharedTools=>sharedTools.filter(item=>Object.hasOwn(terminalProfiles,item.name)).map(item=>({...item,...terminalProfiles[item.name]}));
const resourceTools=Object.freeze([
 resourceTool('list_compute_resources','List resources hosted by AIMatterLab. A listed SSH resource is authenticated. commandAvailable describes its scoped command entry; canAcquire describes conversation access. Acquire the needed capability before using the resource.',{},[],true),
 resourceTool('acquire_compute_resource','Acquire the requested capability for this conversation. Use one selector: resource_id, profile_id, or the alias the human used. For SSH, command is the default where available, terminal opens an interactive channel, and service uses the registered worker. In a live chat, an unresolved target opens the AIMatterLab resource picker. Follow target_selected.retry after the user chooses. An ordinary chat can acquire access with the user’s delegation.',{resource_id:resourceId,profile_id:resourceId,alias:resourceId,access:{type:'string',enum:['command','terminal','service']}}),
 resourceTool('run_compute_command','Run a delegated command or batch on the acquired SSH command lease. A bounded read such as ls, cat, or find can inspect any path the SSH account can read, including outside the workspace. Reuse the request_id for an identical read. Check the original receipt before retrying a write or submission whose outcome is unknown. A standalone cd changes this conversation’s command directory. Environment changes apply to the current batch. Protected operations use desktop review. Read output, exit_code, cwd, job_id and approval_status when returned. Prefer the worker for tracked workflows and jobs.',{
  resource_id:resourceId,request_id:resourceId,command:{type:'string',minLength:1,maxLength:8192}
 },['resource_id','request_id','command']),
 resourceTool('release_compute_resource','Release this conversation’s command, terminal and service lease on this resource.',{resource_id:resourceId},['resource_id']),
]);

export const managedResourceTools=sharedTools=>[...resourceTools,...managedTerminalTools(sharedTools)];
export const managedServiceTools=Object.freeze([...serviceTools,...scheduleTools]);

// Desktop workflow metadata only; never part of the worker's execution capability set.
export const workflowDraftToolName='save_calculation_workflow';
export const roadmapSubmissionTools=Object.freeze([
 tool('submit_calculation_workflow','Freeze and submit the entire saved graph in the current conversation, only when the live human message explicitly requests whole-graph submission. Use the exact original task and revision, or the first real save receipt from this turn. Desktop checks the original human text independently with the current model only at this step. Neither Save nor an ordinary Send alone grants submission. A blocked direction result must not be retried in the same turn. Use the original authorized target. Omit allocation fields already specified by the user or saved in the deployment. The task may size CPU, GPU and memory within the original hard limits and any explicit ceilings; exact human settings are not suggestions. Omit max_seconds unless applying a verified user walltime ceiling or exact setting; the worker resolves site walltime, which is not an estimate or a personal budget. Do not guess paths, choose between eligible targets, or infer permission to spend money. Ask once about unresolved choices and retain the draft. Follow clarification and next_step on a blocked receipt; do not ask for duplicate confirmation or call any other submit tool for this graph. An unknown result must only be observed.',schema({task_id:id,parameter_revision:finiteInteger(0,Number.MAX_SAFE_INTEGER),
  cluster_id:id,queue_target_id:id,max_seconds:finiteInteger(1,604800),
  resources:schema({cpus:finiteInteger(1,2147483647),gpus:finiteInteger(0,2147483647),memory_mb:finiteInteger(1,2147483647)},['cpus','gpus','memory_mb'])},['task_id','parameter_revision'])),
 tool('read_calculation_workflow_submission','Observe the recorded whole-workflow submission on its original authorized service by its existing task and attempt identity. Never dispatches or retries.',schema({task_id:id,attempt_id:{type:'string',pattern:'^[a-f0-9]{64}$'}},['task_id','attempt_id']),true),
]);
export const managedComputeSetupNames=Object.freeze({
 workspace:'read_session_workspace',
 list:'list_resource_tools',
 discover:'discover_resource_tool_scripts',
 plan:'plan_resource_tool_setup',
 start:'start_resource_tool_setup',
 read:'read_resource_tool_setup',
});

const resourceNames=[...resourceTools.map(tool=>tool.name),...Object.values(terminalProfiles).map(tool=>tool.name)];
export const desktopFileToolNames=Object.freeze({
 list:'list_desktop_files',read:'read_desktop_file',write:'write_desktop_file',edit:'edit_desktop_file',run:'run_desktop_program',status:'read_desktop_operation',
});
export const presetOverlayToolNames=Object.freeze({
 inspect:'inspect_workflow_presets',
 edit:'edit_workflow_preset',
 validate:'validate_workflow_preset',
 reset:'reset_workflow_preset',
});
export const diagnosticToolNames=Object.freeze({
 read:'read_diagnostic_attachment',
});
export const subagentGatewayToolName='delegate_subagent';
export const subagentReadOnlyTools=Object.freeze([
 'lookup_user_interface_guide',
 'search_software_docs',
 'read_software_docs',
 'search_scientific_literature',
 'read_runtime_guide',
 'project_skill_catalog',
 'read_project_skill',
 'scientific_skill_catalog',
 'read_scientific_skill',
 'describe_engine',
 'inspect_compute_resource',
 'compute_readiness',
 'discover_local_environments',
 'read_project_input',
 'read_pygas_workflow',
 'read_custom_cv',
 'diagnose_tools',
 'suggest_parameters',
 'search_materials_project',
 'list_source_projects',
 'inspect_source_project',
 'inspect_pygas_catalog',
 'inspect_environment_api',
 'collect_cluster_artifacts',
 'read_cluster_input',
 'read_cluster_result',
 'read_cluster_skill',
 'cluster_browse',
 'list_clusters',
 'probe_cluster',
 'cluster_run_status',
 'cluster_read_log',
 'list_workflows',
 'list_projects',
 'list_environments',
 'list_runs',
 'probe_environment',
 'run_status',
 'read_log',
 'collect_artifacts',
 'inspect_asset',
 'read_run_input',
 'read_artifact',
 'list_shared_terminals',
 'read_shared_terminal',
 'preview_roadmap',
 'roadmap_status',
 'list_compute_resources',
 'list_compute_terminals',
 'read_compute_terminal',
 'read_session_workspace',
 'list_resource_tools',
 'discover_resource_tool_scripts',
 'read_resource_tool_setup',
 'read_queue_billing',
 'inspect_compute_service',
 'read_compute_run_status',
 'read_compute_run_log',
 'collect_compute_artifacts',
 'read_compute_artifact',
 'read_compute_run_input',
 'list_task_schedules',
 'task_schedule_status',
 'list_desktop_files',
 'read_desktop_file',
 'read_desktop_operation',
 'inspect_workflow_presets',
 'validate_workflow_preset',
 'read_diagnostic_attachment',
 'read_frontend_customization',
]);
export const managedComputeCapabilities=Object.freeze({
 version:2,
 dshVisible:Object.freeze([
  ...resourceNames,...managedServiceTools.map(tool=>tool.name),...roadmapSubmissionTools.map(tool=>tool.name),...Object.values(managedComputeSetupNames),...Object.values(desktopFileToolNames),...Object.values(presetOverlayToolNames),...Object.values(diagnosticToolNames),subagentGatewayToolName,
 ]),
 // Transport approval forwards these calls to main-owned review and lease checks.
 codexDesktopApproval:Object.freeze([
  ...resourceNames,...managedServiceTools.map(tool=>tool.name),...roadmapSubmissionTools.map(tool=>tool.name),...Object.values(managedComputeSetupNames),...Object.values(desktopFileToolNames),...Object.values(presetOverlayToolNames),...Object.values(diagnosticToolNames),subagentGatewayToolName,
 ]),
});
