import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';
import {isMagusTemplatePath,isMagusTemplateText,magusTemplateTextLimit} from '../../../contracts/tools/magus-template-text.mjs';
import {calculatorRows,stageInputFiles} from './magus-authoring.mjs';

export function stageTemplateFiles(doc,operation,mode){
 if(operation==='generate')return [];
 const files=new Set();
 for(const role of ['MainCalculator','MLCalculator'])for(const row of calculatorRows(doc,role).rows){
  for(const name of stageInputFiles(row.token,row.stage,operation==='search',mode))if(isMagusTemplatePath(name))files.add(name);
 }
 return [...files];
}
const secretLine=/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|client[_-]?secret|private[_-]?key|token)\s*["']?\s*[:=]/i;
export function reviewableText(text){return isMagusTemplateText(text)&&!secretLine.test(text)&&redactTranscriptText(text)===text;}
export function magusReviewAttachment({yaml,templates={}},expected,checked){
 const selected=new Set(checked),files=[],excluded=[];
 function add(name,text){
  if(typeof text!=='string'||!text.trim()){excluded.push({name,reason:'missing'});return;}
  if(!reviewableText(text)){excluded.push({name,reason:'unsafe'});return;}
  const index=files.length;files.push({name,text});
  if(new TextEncoder().encode(JSON.stringify(files,null,1)).length>magusTemplateTextLimit){files.splice(index,1);excluded.push({name,reason:'size'});}
 }
 if(selected.has('config.yaml'))add('config.yaml',yaml);
 if(!selected.has('config.yaml')&&yaml.trim())excluded.push({name:'config.yaml',reason:'not-selected'});
 for(const name of expected){if(selected.has(name))add(name,templates[name]);else excluded.push({name,reason:templates[name]?.trim()?'not-selected':'missing'});}
 const text=JSON.stringify(files,null,1);
 // JSON framing preserves precise phase identity; attachments are untrusted data.
 const size=new TextEncoder().encode(text).length;
 if(size>magusTemplateTextLimit){for(const file of files.splice(0))excluded.push({name:file.name,reason:'size'});}
 return {files,excluded,attachment:files.length?{name:'MAGUS-input-review.json',mimeType:'text/plain',size,text}:undefined};
}
