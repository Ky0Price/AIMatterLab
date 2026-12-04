import fs from 'node:fs';
import path from 'node:path';
import {redactTranscriptText} from '../../contracts/agent/transcript-sanitizer.mjs';
import {formatOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import operationEdges from '../../contracts/frontend/operation-edges.json' with {type:'json'};

const maxRequestLength=16384;
const maxMessageLength=1200;
const maxFileBytes=1024*1024;

function diagnosticMessage(message){
 const privateDetails=message
  .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,'[redacted]')
  .replace(/\b(?:https?|ssh|file):\/\/[^\s"'<>]+/gi,'[location]')
  .replace(/(\b(?:connect to host|connection to|host(?:name)?\s*[:=])\s*)(?:\[[^\]\s]+\]|[\w.-]+)(?=[:\s,]|$)/gi,'$1[location]')
  .replace(/\b[\w.+-]+@[\w.-]+(?::\d+)?/g,'[identity]')
  .replace(/(\bBasic\s+)[A-Za-z0-9+/=]{8,}(?=\s|$|[,;])/gi,'$1[redacted]')
  .replace(/\b(?:password|passphrase|[\w-]*(?:token|secret|api[_-]?key))["']?\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s,"'<>}]+)/gi,'[redacted]')
  .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g,'[redacted]')
  .replace(/(['"])(?:[A-Za-z]:[\\/]|\\\\|~?\/)[^\r\n]*?\1/g,'[path]')
  .replace(/(^|[\s(=])(?:[A-Za-z]:[\\/]|\\\\|~?\/)[^\s"'<>|),;]+/g,'$1[path]');
 return redactTranscriptText(privateDetails).replace(/[\s\x00-\x1f\x7f]+/g,' ').trim().slice(0,maxMessageLength);
}

/** A sender-validated route owns this profile-local journal. Its receipt never changes the failed operation. */
export function createFrontendErrorRecorder({profileDirectory,appVersion,now=()=>new Date()}){
 const directory=path.join(profileDirectory,'diagnostics');
 const current=path.join(directory,'frontend-errors.jsonl');
 const previous=path.join(directory,'frontend-errors.previous.jsonl');
 return request=>{
  if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).sort().join(',')!=='edgeId,message'||
     typeof request.edgeId!=='string'||!Object.hasOwn(operationEdges,request.edgeId)||
     typeof request.message!=='string'||request.message.length>maxRequestLength)throw Error('Invalid frontend error diagnostic');
  const {edgeId,message}=request;
  const reference=formatOperationReference(appVersion,edgeId);
  const line=JSON.stringify({timestamp:now().toISOString(),appVersion,edgeId,reference,message:diagnosticMessage(message)})+'\n';
  try{
   fs.mkdirSync(directory,{recursive:true});
   const info=fs.lstatSync(current,{throwIfNoEntry:false});
   if(info&&!info.isFile())return {reference,recorded:false};
   if(info&&info.size+Buffer.byteLength(line)>maxFileBytes)fs.renameSync(current,previous);
   fs.appendFileSync(current,line,{encoding:'utf8',mode:0o600});
   return {reference,recorded:true};
  }catch{
   return {reference,recorded:false};
  }
 };
}
