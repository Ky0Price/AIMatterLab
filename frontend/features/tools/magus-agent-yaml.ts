import {createContext} from 'react';
import {readSessionDraft,writeSessionDraft} from '../../ui/session-drafts';
import {magusTemplateSelectionKey} from '../../ui/magus-text';
import {draftKey,inspectYaml,type AuthorDraft} from './magus-authoring.mjs';

export const MagusAgentYaml=createContext<{canAdopt:(token:string)=>boolean;adopt:(token:string,text:string)=>void}|null>(null);
const operations=['generate','calculate','search'] as const;
export function magusAgentDraft(scope:string,token:string){
 for(const op of operations){
  const key=draftKey(scope,op),draft=readSessionDraft<AuthorDraft>(key)?.value;
  if(draft?.agentToken===token)return {op,key,draft};
 }
}
export function movePendingMagusDraft(from:string,to:string,token:string){
 const source=magusAgentDraft(from,token);
 if(!source)return;
 const destination=draftKey(to,source.op);
 if(readSessionDraft(destination))return;
 writeSessionDraft(destination,source.draft);
 writeSessionDraft(source.key,{...source.draft,agentToken:undefined});
 writeSessionDraft(magusTemplateSelectionKey(to),'magus.'+source.op);
}
export function adoptMagusAgentYaml(scope:string,token:string,text:string){
 const source=magusAgentDraft(scope,token);
 if(!source||!inspectYaml(text).doc||!text.trim())return false;
 writeSessionDraft(source.key,{...source.draft,editing:text,agentToken:undefined});
 writeSessionDraft(magusTemplateSelectionKey(scope),'magus.'+source.op);
 return true;
}
