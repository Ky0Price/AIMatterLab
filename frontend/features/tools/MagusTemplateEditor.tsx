import {useEffect,useRef,useState} from 'react';
import {invoke} from '../../api/studio';
import {operationErrorMessage} from '../../api/operation-diagnostics';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import {CodeEditor} from '../../ui/widgets';
import {useConfirm} from '../../ui/ConfirmDialog';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import {isMagusTemplateText} from '../../../contracts/tools/magus-template-text.mjs';
import {l} from './MagusAuthoringForm';
import type {MagusTextResource} from './MagusAuthoring';
const request:TypedInvoke=invoke;
export default function MagusTemplateEditor({name,value,path,resource,save,close}:{name:string;value?:string;path?:string;resource?:MagusTextResource;save:(v:string)=>void;close:()=>void}){
 const [text,setText]=useState(value??''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const alive=useRef(false),pending=useRef(false),latest=useRef(text);latest.current=text;
 const ask=useConfirm();
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function read(source:'local'|'project'){
  if(pending.current||source==='project'&&(!resource||!path?.trim()))return;
  pending.current=true;setBusy(true);setError('');
  const before=latest.current;
  try{
   const result=source==='project'&&resource&&path?await request('tools.resource.magusTemplate',{...resource,path:path.trim()}):await request('file.magusTemplate',{destination:name});
   if(!result||!alive.current||before!==latest.current)return;
   if(before&&before!==result.text&&!await ask({title:l('替换模板编辑内容','Replace template contents'),target:name,consequence:l('读取文件会替换此处未保存的内容，原文件不变。','Reading replaces the editor contents without changing the source file.'),confirmLabel:l('替换内容','Replace contents')}))return;
   if(alive.current&&before===latest.current){setText(result.text);setRevision(v=>v+1);}
  }catch(e){if(alive.current)setError(operationErrorMessage('magus.template-read',e));}
  finally{pending.current=false;if(alive.current)setBusy(false);}
 }
 async function saveAs(){
  if(pending.current||!isMagusTemplateText(text))return;
  pending.current=true;setBusy(true);setError('');
  try{await request('file.saveMagusTemplate',{destination:name,text});}
  catch(e){if(alive.current)setError(operationErrorMessage('magus.template-save',e));}
  finally{pending.current=false;if(alive.current)setBusy(false);}
 }
 async function cancel(){if(text===(value??'')||await ask({title:l('放弃未保存的模板修改？','Discard unsaved template edits?'),target:name,consequence:l('保留上次保存的草稿。','Keep the previously saved draft.'),confirmLabel:l('放弃修改','Discard edits')}))close();}
 const valid=isMagusTemplateText(text);
 return <section className="magus-yaml-page" data-testid="magus-template-text-editor" aria-label={l('阶段模板编辑器','Stage template editor')}>
  <h4><code>{name}</code></h4>
  <div className="button-row">
   <Button data-testid="magus-template-read-local" disabled={busy} onClick={()=>void read('local')}>{l('打开本机模板','Open local template')}</Button>
   {resource&&<Button data-testid="magus-template-read-project" disabled={busy||!path?.trim()} onClick={()=>void read('project')}>{l('读取已绑定的项目文件','Read bound project file')}</Button>}
  </div>
  <div className="magus-yaml-text"><CodeEditor key={revision} language={/\.ya?ml$/i.test(name)?'yaml':/\.json$/i.test(name)?'json':'plaintext'} syncValue={false} value={text} onChange={setText}/></div>
  {!valid&&<Notice compact severity="warning">{l('模板需为不超过 256 KiB 的 UTF-8 文本。','Use UTF-8 template text up to 256 KiB.')}</Notice>}
  <p className="muted">{l('保存到草稿不会覆盖源文件。用于计算时，请另存为模板文件并绑定到对应的计算项目。','Saving a draft leaves the source untouched. For a job, save a template file and bind it in the compute project.')}</p>
  <div className="button-row">
   <Button variant="primary" disabled={busy||!valid} data-testid="magus-template-save-draft" onClick={()=>save(text)}>{l('保存模板草稿','Save template draft')}</Button>
   <Button disabled={busy||!valid} data-testid="magus-template-save-copy" onClick={()=>void saveAs()}>{l('另存模板文件','Save template as')}</Button>
   <Button disabled={busy} onClick={()=>void cancel()}>{l('返回','Back')}</Button>
  </div>
  {error&&<Notice compact severity="error">{error}</Notice>}
 </section>;
}
