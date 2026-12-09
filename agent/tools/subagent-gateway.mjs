import {subagentGatewayToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {sanitizeTranscript} from '../../contracts/agent/transcript-sanitizer.mjs';

const definition=Object.freeze({
 name:subagentGatewayToolName,
 description:'Delegate a bounded read-only research, codebase/input inspection, or log-diagnosis subtask to an isolated read-only subagent running in the background of this session. Subagents cannot write files, run commands, submit jobs, request approvals, or spawn further subagents.',
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:false},
 inputSchema:{
  type:'object',
  additionalProperties:false,
  required:['task'],
  properties:{
   task:{type:'string',minLength:1,maxLength:16000,description:'Concrete read-only investigation, verification, or summarization task for the subagent.'},
   role:{type:'string',minLength:1,maxLength:120,description:'Short role label for logging, e.g. "Log Analyzer" or "Input Inspector".'},
   context:{type:'string',maxLength:16000,description:'Optional concise background facts or target identifiers needed by the subagent.'},
   timeout_seconds:{type:'integer',minimum:5,maximum:180,description:'Optional timeout budget in seconds (5-180). Defaults to 150.'},
  },
 },
});

/**
 * Create the unified MCP `delegate_subagent` tool controller for Codex, Kimi, and fallback bridges.
 */
export function createSubagentGateway({runSubagent,maxConcurrent=4,timeoutMs=150000,getSecrets=()=>[]}){
 if(typeof runSubagent!=='function')throw Error('createSubagentGateway requires runSubagent');
 let activeCount=0;
 const owns=name=>name===subagentGatewayToolName;

 async function call(name,args={},scope,{signal}={}){
  if(!owns(name))throw Error('Unknown subagent gateway tool');
  if(!scope?.sessionId||!scope?.threadId||scope.checkCurrent?.()!==true)throw Error('Select the current conversation before delegating a subagent');
  if(scope.isSubagent===true)throw Error('subagent_recursion_denied');
  if(signal?.aborted)throw Error('subagent_aborted');
  const task=typeof args.task==='string'?args.task.trim():'';
  if(!task)throw Error('Invalid subagent task: provide a non-empty task description');
  const role=typeof args.role==='string'&&args.role.trim()?args.role.trim().slice(0,120):'Read-only Explorer';
  const context=typeof args.context==='string'?args.context.slice(0,16000):'';
  const budgetMs=Number.isInteger(args.timeout_seconds)?Math.min(180000,Math.max(5000,args.timeout_seconds*1000)):timeoutMs;
  if(activeCount>=maxConcurrent)throw Error('subagent_concurrency_limit_reached');

  activeCount++;
  const timeoutController=new AbortController();
  const timer=setTimeout(()=>timeoutController.abort(Error('subagent_timeout')),budgetMs);
  const combinedSignal=signal?AbortSignal.any([signal,timeoutController.signal]):timeoutController.signal;
  try{
   const result=await runSubagent({task,role,context,scope,signal:combinedSignal});
   return sanitizeTranscript(result??{status:'completed',provider:scope.provider,role,summary:''},getSecrets());
  }finally{
   clearTimeout(timer);
   activeCount--;
  }
 }

 return {tools:()=>[definition],owns,call,active:()=>activeCount};
}
