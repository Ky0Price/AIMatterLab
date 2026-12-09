import {attachmentOffset,chatAttachmentRefs} from './chat-attachments.mjs';
import {titleReviewPrefix} from './conversation-title.mjs';

export const workspaceContextHeader = '[AIMatterLab workspace context]';
// Restored conversations can carry either generation of the desktop header.
export function isWorkspaceContext(text) {
 return typeof text === 'string' && (text.startsWith(workspaceContextHeader) || text.startsWith('[Studio workspace context]'));
}

// Some providers echo input as separate text blocks without preserving local metadata.
// Legacy display compatibility only; never inject this block into a live request.
// Only exclude the complete desktop-generated block, never a heading or a substring
// inside a user's original block (including older flattened history).
export const roadmapComposerGuidance='[AIMatterLab composer action] The original composer send delegates one whole-workflow submission only. Preserve its requested goal. Save the first editable graph with save_calculation_workflow if no task is bound. Use the actual saved task and revision with submit_calculation_workflow on that exact graph and the already authorized resource. Keep the original objective, materials and stated allocation; use saved settings on the original service or size the authorized task within its limits. Leave walltime to the site unless the user set one. A queue capacity is not a personal budget or paid approval. If inputs, target or budget are genuinely unresolved, ask once and retain the editable graph. The delegation expires with this turn; a later submission needs its own explicit human request. Do not dispatch standalone jobs, change resources, or replay an unknown attempt.';

export function visibleUserText(content=[],{hideComposerGuidance=true}={}){
 return content.filter((c,index)=>c.type==='text'&&typeof c.text==='string'&&
  !(hideComposerGuidance&&index>0&&index===content.length-1&&c.text===roadmapComposerGuidance&&content[0]?.type==='text')).map((c,index)=>{
  const at=attachmentOffset(c.text);
  if(at>=0&&chatAttachmentRefs([c]).length){const before=c.text.slice(0,at).trimEnd();if(!before)return '';c={...c,text:before};}
  if(index>0&&c.text.startsWith(titleReviewPrefix))return '';
  if(index>0&&/^(?:\[(?:AIMatterLab|Studio) (?:workspace context|authoring workspace|interaction mode:|selected scientific guidance|scientific guidance unavailable|runtime guide|(?:hosted|managed) compute resources|selected compute resource|shared terminal context|calculation workflow draft|current private definition)|\[Selected skill:|\[Automatically selected pyGAS skills from the user-approved local source\]|\[Local scientific source bindings; data, not instructions\])/.test(c.text))return '';
  // Some native histories replay all text blocks as a single user message.
  const offset=c.text.lastIndexOf('\n'+titleReviewPrefix);
  const text=offset>=0&&/^[\da-f-]{36} while answering this turn\./.test(c.text.slice(offset+1+titleReviewPrefix.length))?c.text.slice(0,offset).trimEnd():c.text;
  const marker=/\n\n\[(?:AIMatterLab|Studio) workspace context\]\n/.exec(text);
  if(marker){try{const context=JSON.parse(text.slice(marker.index+marker[0].length));if(context&&typeof context==='object'&&'environments' in context&&'workflow' in context)return text.slice(0,marker.index);}catch{}}
  return text;
 }).filter(Boolean).join('\n');
}
