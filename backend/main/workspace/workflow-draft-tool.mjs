import taskDraftSchema from '../../../contracts/workflows/task-draft.schema.json' with {type:'json'};
import roadmapSchema from '../../../contracts/workflows/roadmap.schema.json' with {type:'json'};
import {normalizeInlineSchema, validateToolJson} from '../../../contracts/tools/tool-package.mjs';
import {normalizeSteps} from '../../../contracts/workflows/task-fields.mjs';
import {validateRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import {workflowDraftToolName} from '../../../contracts/agent/managed-compute-capabilities.mjs';

const {$id, ...roadmap} = roadmapSchema;
const inputSchema = {...taskDraftSchema, properties:{...taskDraftSchema.properties, roadmap}};
const stepSchema = taskDraftSchema.properties.steps.items.anyOf[1];

export const conversationDraftTool = {
  name:'present_task',
  description:'Save the current conversation-owned calculation draft and optional workflow roadmap. Use the supplied task_id, actual input paths, and known values. List inputs the user still needs to supply. Use a few primary fields (display.advanced=false); put less-used controls in the secondary tier. An optional exact tool_function recommends placement only, not permission or execution. This saves a draft without reading files, approving execution, or submitting a job.',
  inputSchema,
  annotations:{readOnlyHint:false, destructiveHint:false},
};

const {task_id: _taskId, ...draftProperties} = inputSchema.properties;
const chatDraftSchema = {...inputSchema, required:inputSchema.required.filter(key=>key!=='task_id'),
   properties:{...draftProperties,user_request:{type:'string',minLength:1,maxLength:500,description:'Only if generation was previously turned off: quote the part of the latest human message that explicitly asks to save or organize this workflow. Omit for ordinary automatic generation.'}}};
export const chatWorkflowDraftTool = {
  name:workflowDraftToolName,
  description:'Save the first editable calculation workflow for this conversation. Use when the human asks to formulate or consolidate a workflow, when generation was manually enabled for the calculation, or when the agreed scientific plan is mature enough to make reviewable. Include known inputs, scientific steps and editable uncertainties; do not invent values or files. Saving enables Generate calculation workflow for this conversation and does not grant files, deployment, execution or submission. Do not call for read-only discussion, independent jobs, or to replace an existing workflow.',
  inputSchema:chatDraftSchema,
  annotations:{readOnlyHint:false, destructiveHint:false},
};

function checkedDraft(args,schema,tool){
  validateToolJson(args);
  const value=normalizeInlineSchema(args,schema,tool);
  if(!value.name.trim()||value.missing_fields.some(field=>!field.trim()))throw Error('Invalid task name or missing requirements');
  for(const step of value.steps)if(typeof step!=='string')normalizeInlineSchema(step,stepSchema,tool+'.steps');
  normalizeSteps(value.steps,value.parameters,value.missing_fields);
  if(Object.hasOwn(value,'roadmap'))value.roadmap=validateRoadmap(value.roadmap);
  return value;
}

// task.create can inherit the current project's workspace before worker authoring
// starts. Its editable steps and parameters still belong to the desktop draft.
export function isConversationDraft(task) {
  return task?.workflowVersion === 2 && !task.authoring && !task.inputBinding && !task.customCv && !task.composition
    && (!task.workspace || (!!task.projectId && task.workspace.id === task.projectId));
}

export function createConversationDraftTool({records, assertScope, workflowDraftTurn=()=>null, scopeCurrent=scope=>scope.checkCurrent?.()===true}) {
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
        const {task,created}=records.startConversationDraft(scope.provider,scope.threadId,value,turn.request);
        return {status:created?'draft':'existing',kind:'task-parameters',id:task.id,task_id:task.id,
          parameter_revision:task.parameterRevision,has_roadmap:!!task.roadmap,missing_fields:task.missingFields||[]};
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
        missing_fields:saved.missingFields};
    }
  };
}
