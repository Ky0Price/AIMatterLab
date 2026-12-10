import taskDraftSchema from '../../../contracts/workflows/task-draft.schema.json' with {type:'json'};
import roadmapSchema from '../../../contracts/workflows/roadmap.schema.json' with {type:'json'};
import {normalizeInlineSchema, validateToolJson} from '../../../contracts/tools/tool-package.mjs';
import {normalizeSteps} from '../../../contracts/workflows/task-fields.mjs';
import {projectRoadmapDisplayGroups,validateRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import {workflowDraftToolName} from '../../../contracts/agent/managed-compute-capabilities.mjs';

const {$id, ...roadmap} = roadmapSchema;
const inputSchema = {...taskDraftSchema, properties:{...taskDraftSchema.properties, roadmap}};
const formSteps = taskDraftSchema.properties.steps;
const stepSchema = formSteps.items.anyOf[1];
const graph = roadmap.properties;
const draftShapeGuidance = [
  'Top-level steps are form sections: [{id,title,fields:[{key,label,type,required}]}]; strings are text only. Use objects for editable fields.',
  'Optional roadmap: {schema_version:1,resources:[{id,label,...}],inputs:[resourceId],outputs:[resourceId],steps:[{id,tool,label,inputs:[{port,resource}],outputs:[{port,resource}]}]}.',
  'Use numeric 1 and string resource IDs in roadmap inputs/outputs. Use registered tool/function and port IDs; bindings reference declared resources.',
  'Match forms to real invocations by id. Where provided, field keys, parameter_field and initial resource field are real dot paths into parameters.',
  'Do not invent data sources: use actual initial inputs or producer outputs. Boundary basis: "user" for supplied, confirmed or delegated intent; "inferred" for proposals; omit if unknown.',
].join(' ');
const displayGroupsGuidance = 'Optional roadmap.display_groups reference real invocations, even non-adjacent. Use note/resource for read-only context, field for an exact form binding, or native ({step_id,port,row_id,stage}) for an observed adapter row and 1-based stage on a bound initial input port, never a produced artifact. Editability requires a resolved source.';
const displayGroupsReceipt = task => task.roadmap?.display_groups ? {display_groups:projectRoadmapDisplayGroups(task.roadmap,task)} : {};

export const conversationDraftTool = {
  name:'present_task',
  description:'Update only the owned draft with the supplied task_id. '+draftShapeGuidance+' List missing inputs. Use a few primary fields (display.advanced=false); tool_function is only a placement hint. Save only: no file reads or permission to execute. '+displayGroupsGuidance,
  inputSchema,
  annotations:{readOnlyHint:false, destructiveHint:false},
};

const {task_id: _taskId, ...draftProperties} = inputSchema.properties;
const chatDraftSchema = {...inputSchema, required:inputSchema.required.filter(key=>key!=='task_id'),
   properties:{...draftProperties,user_request:{type:'string',minLength:1,maxLength:500,description:'Only if generation was previously turned off: quote the part of the latest human message that explicitly asks to save or organize this workflow. Omit for ordinary automatic generation.'}}};
export const chatWorkflowDraftTool = {
  name:workflowDraftToolName,
  description:'Save the first editable workflow for this conversation; omit task_id. '+draftShapeGuidance+' Use when requested, enabled, or an agreed plan is ready. List unknowns. Save only; no access, deployment or execution. Not for read-only discussion or independent jobs. '+displayGroupsGuidance,
  inputSchema:chatDraftSchema,
  annotations:{readOnlyHint:false, destructiveHint:false},
};

const wrongShape = /^(?:unknown field|required|expected (?:array|object|string))$/;

// Resolve the normalizer's location against the advertised schema, never the
// supplied object. This adds one local hint and does not validate or repair data.
function shapeHint(error,schema,root){
  if(typeof error?.message!=='string')return;
  const [path,reason]=error.message.split(': ',2);
  if(!path.startsWith(root)||(!wrongShape.test(reason)&&reason!==`expected ${graph.schema_version.const}`))return;
  const location=path.slice(root.length);
  if(!/^(?:\.[a-z_][a-z_0-9]*|\[\d{1,3}\])*$/.test(location))return;
  let rule=schema,parent;
  for(const [,key] of location.matchAll(/\.([a-z_][a-z_0-9]*)|\[\d+\]/g)){
    parent=rule;
    rule=key ? (Object.hasOwn(rule.properties||{},key)?rule.properties[key]:undefined) : rule.items;
    if(!rule)return;
  }
  if(reason==='required'||rule===graph.inputs.items||rule===graph.outputs.items)rule=parent;
  if(!rule)return;
  if(rule===formSteps)return 'Top-level steps use strings (text only) or objects with id, title and fields, not graph invocations.';
  if(rule===graph.schema_version)return `Use numeric ${rule.const} for schema_version.`;
  if(rule===graph.inputs||rule===graph.outputs)return 'Use an array of declared resource ID strings, not port bindings.';
  if(rule.items?.required)return `Use an array of {${rule.items.required.join(', ')}} objects.`;
  if(rule.additionalProperties===false&&rule.properties){
    const keys=reason==='unknown field'?` Allowed keys: ${Object.keys(rule.properties).join(', ')}.`:'';
    return `Use an object. Required keys: ${rule.required?.join(', ')||'none'}.${keys}`;
  }
}

function normalizeDraftShape(args,schema,location){
  try{return normalizeInlineSchema(args,schema,location);}
  catch(error){
    const hint=shapeHint(error,schema,location);
    if(hint)error.message+='; '+hint;
    throw error;
  }
}

// The graph validator also reports identity conflicts. Its original error kind
// remains useful, but its interpolated ids are authored data, not schema keys.
const graphIdentityErrors = /^(Unknown roadmap (?:resource|prerequisite|display group member)|Use one roadmap component representation|Duplicate roadmap (?:component|prerequisite|port|display group member)|Multiple roadmap sources|Cyclic roadmap|Invalid roadmap display group summary) /;

function checkedDraft(args,schema,tool){
  validateToolJson(args);
  const value=normalizeDraftShape(args,schema,tool);
  if(!value.name.trim()||value.missing_fields.some(field=>!field.trim()))throw Error('Invalid task name or missing requirements');
  for(const step of value.steps)if(typeof step!=='string')normalizeDraftShape(step,stepSchema,tool+'.steps');
  normalizeSteps(value.steps,value.parameters,value.missing_fields);
  if(Object.hasOwn(value,'roadmap')){
    try{value.roadmap=validateRoadmap(value.roadmap);}
    catch(error){
      const match=graphIdentityErrors.exec(error.message);
      if(match)error.message=match[1];
      throw error;
    }
  }
  return value;
}

// task.create can inherit the current project's workspace before worker authoring
// starts. Its editable steps and parameters still belong to the desktop draft.
export function isConversationDraft(task) {
  return task?.workflowVersion === 2 && !task.authoring && !task.inputBinding && !task.customCv && !task.composition
    && (!task.workspace || (!!task.projectId && task.workspace.id === task.projectId));
}

export function createConversationDraftTool({records, assertScope, workflowDraftTurn=()=>null, scopeCurrent=scope=>scope.checkCurrent?.()===true, onFirstSave=()=>{}}) {
  const starting = new Map();
  return {
    chatTool(scope){
      return scope.sessionId&&!scope.taskId&&!scope.isSubagent?[chatWorkflowDraftTool]:[];
    },
    open(args,scope){
      try{
        const turn=workflowDraftTurn(scope);
        if(scope.isSubagent||!scope.threadId||scope.taskId||!scope.sessionId||!scopeCurrent(scope)||!turn)
          throw Error('An active human conversation turn is required to save a calculation workflow');
        const value=checkedDraft(args,chatDraftSchema,workflowDraftToolName);
        // An ordinary Send is not permission to override a human opt-out.
        // startConversationDraft checks an explicit save excerpt against the live request.
        const {task,created}=records.startConversationDraft(scope.provider,scope.threadId,value,turn.request);
        const receipt={status:created?'draft':'existing',kind:'task-parameters',id:task.id,task_id:task.id,
          parameter_revision:task.parameterRevision,has_roadmap:!!task.roadmap,missing_fields:task.missingFields||[],...displayGroupsReceipt(task)};
        // Pass the internal receipt, never one supplied by a provider. A denied
        // execution binding must not truncate or turn a committed save into failure.
        if(created){try{onFirstSave(scope,task,receipt);}catch{/* No delegation if the binding cannot be witnessed. */}}
        return receipt;
      }catch(error){throw Object.assign(error,{operationNotStarted:true});}
    },
    async withPlanningThreadStart(session, start) {
      if (!session?.id || session.threadId !== null) return start();
      starting.set(session.id, session);
      try { return await start(); }
      finally { if (starting.get(session.id) === session) starting.delete(session.id); }
    },
    list(scope) {
      if (!scope.sessionId) return null;
      // Codex indexes tool schemas while creating the native thread, before it
      // returns the ID used to bind a task. Calls still require the saved owner.
      if (!scope.threadId && !scope.taskId && starting.get(scope.sessionId)?.provider === scope.provider)
        return {tools:[conversationDraftTool]};
      if (!scope.threadId || !scope.taskId) return null;
      const task = records.bound(scope.provider, scope.threadId);
      return task?.id === scope.taskId && isConversationDraft(task) ? {tools:[conversationDraftTool]} : null;
    },
    call(args, scope) {
      let value;
      try {
        const task = assertScope(scope);
        if (!isConversationDraft(task) || args.task_id !== task.id) throw Error('The draft must belong to this conversation');
        value = checkedDraft(args, inputSchema, 'present_task');
        assertScope(scope);
      } catch (error) {
        throw Object.assign(error, {operationNotStarted:true});
      }
      const saved = records.presentDraft(scope.provider, scope.threadId, value);
      return {status:'draft', task_id:saved.id, parameter_revision:saved.parameterRevision, has_roadmap:!!saved.roadmap,
        missing_fields:saved.missingFields,...displayGroupsReceipt(saved)};
    }
  };
}
