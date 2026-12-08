import {workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';

/** Current UI intent does not replace the user's current delegation or tool scope. */
export function interactionFlags({planningMode=false,reviewMode=false}={}){
 if(typeof planningMode!=='boolean'||typeof reviewMode!=='boolean')throw Error('Invalid interaction mode');
 return {planningMode,reviewMode};
}

export function interactionModeContext({planningMode=false,reviewMode=false,scope='chat'}={}){
 ({planningMode,reviewMode}=interactionFlags({planningMode,reviewMode}));
 if(!['chat','workflow','terminal','private-definition'].includes(scope))throw Error('Invalid interaction scope');
 const mode=reviewMode?'review':planningMode?'planning':scope==='workflow'?'workflow':'chat';
 const current='[AIMatterLab interaction mode: '+mode+']\nCurrent capability scope: '+scope+'.\nCurrent Generate calculation workflow preference: '+(planningMode?'enabled (planningMode=true)':'disabled (planningMode=false)')+'. This current request supersedes earlier messages, summaries and restored history about this setting. '+(planningMode?'Workflow generation is enabled; do not ask the user to enable it again.':'Workflow generation is off; this does not discard an existing bound workflow.')+'\n';
 const boundary='Switching the checkbox preserves this conversation and its verified resource permissions. Reuse the original authorized resource and its confirmed session workspace when the calculation continues there. A different resource or capability requires its own verification. Under the Two-Tier Security Model, read-only inspection outside the workspace, read/write/targeted-edit/execution inside the workspace (including preset overlays), and bound external tools whose primary outputs stay inside the workspace are auto-approved. Within the current user delegation and verified tool scope, autonomously debug, patch overlays/inputs, check, build, run and retry definitely failed attempts; reserve user interruption for genuine scientific choices or red high-risk out-of-bounds approvals (高危操作审批). Honor explicit draft-only/no-run/stop requests. Keep checks, execution state and authorization separate. Never replay an unconfirmed job or widen execution limits.';
 const guidance={
  chat:'Use the current authorized compute tools for resource leases, queue inspection, environment setup and explicitly delegated independent jobs.',
  terminal:'This turn uses an explicitly shared terminal. Continue within its current scope. Saving a local draft needs no worker; access to scientific files, authoring, deployment and execution still requires its own verified service and authorization.',
  'private-definition':'Only the explicitly shared current private definition is available. The checkbox does not expand that sharing to workflow files or other private data.',
  workflow:[
   'Continue the existing workflow within its current authoring scope, even when the checkbox is off. When asked to plan and arrange execution, save the roadmap and real input references, prepare the authorized target and continue to the applicable execution review or submission step. The current request controls whether any calculation may be run. Create a separate workflow only at the user’s request.',
   'For missing non-file scientific parameters, first use version-matched manuals, inspected inputs and evidence-based inference. Search public documentation or literature when the result is uncertain or the user requests research. Honor offline or internal-only requests. Check applicability to the actual system and cite the evidence for selected values. Preserve explicit user choices. If uncertainty remains or research is unavailable, keep the field blank and editable in steps and list its key in missing_fields when saving with present_task. Continue filling independent fields.',
   'For a user-named desktop directory use find_local_input_files. Use import_workflow_input for its selected file, an explicit desktop file, or a public HTTPS data download. Use copy_project_inputs for files on the selected SSH worker. Put the verified saved path in its proper file field and parameters.files.',
   'Generate required control files such as run.in or nep.in from the user’s goal, resolved parameters, actual input basenames and the selected software version. Save with write_project_input and read the result back with read_project_input. Bind that path in the control-file field and parameters.files. When a needed decision is still unresolved, keep it editable and report the draft state. On requested changes, synchronize the real control file with the current form values.',
   'Group workflow form fields by purpose using stable step IDs and readable labels. For training, separate configuration and dataset inputs, training controls, and optimizer or loss settings. Keep original datasets or evaluation-only files in evidence or the relevant evaluation workflow when this execution does not use them. If present_task advertises reference_only, show reference files using optional file or files fields under provenance.* or references.* with reference_only:true. Keep the execution inputs in parameters.files and their own engine fields.',
  ].join('\n'),
 };
 const progress='For an action request, take the next available authorized step. When a supported action needs user permission, use its AIMatterLab confirmation path and wait for the decision on that exact operation. Continue independent work, such as inspecting the original target or preparing the remaining inputs. Report the actual receipt and distinguish pending approval, user decline, a failed check, and an unconfirmed dispatch.';
 return current+guidance[scope]+'\n'+boundary+'\n'+progress;
}

/** Only describe generation for a real human turn that has no workflow yet. */
export function conversationDraftContext({planningMode=false,optedOut=false}={}){
 const intent=optedOut?
  'The user turned off unsolicited generation. Save a draft only if the current human message clearly requests one, and quote that request verbatim in user_request. ':
  (planningMode?'Generation is enabled for this turn. ':'Generation is off by default. ')+
  'Save a draft when the user asks directly or indirectly to turn the discussion into a reusable calculation workflow, or when a sustained scientific discussion has reached concrete goals, inputs, steps and expected outputs suitable for review. ';
 return '[AIMatterLab calculation workflow draft]\n'+intent+
  'Do not save for quoted examples, questions about workflows, unresolved brainstorming, requests to discuss only, or standalone job delegation. Honor no-save instructions. Use '+workflowDraftToolName+' when advertised. Read workflow.roadmap guidance when relevant. Save editable scientific steps and known parameters; leave unknowns blank and list the missing fields. Do not invent inputs or paths. A successful save turns on Generate calculation workflow in this conversation. It does not authorize or prepare deployment, validation, execution or submission. Those require their own current delegation and verified scope. Report a draft as saved only after a successful tool receipt.';
}
