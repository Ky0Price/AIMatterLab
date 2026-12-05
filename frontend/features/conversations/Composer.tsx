import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import {LoadingState} from '../../ui/States';
import {ArrowUp,ListPlus,Paperclip} from 'lucide-react';
import {useImperativeHandle,useRef,useState,useSyncExternalStore,type ReactNode,type RefObject} from 'react';
import type {ChatAttachmentRef} from '../../../contracts/dto/chat-attachments';
import {t,tr} from '../../ui/i18n';
import {ChatFiles} from './ChatFiles';
import type {ComposerDraftStore} from './composer-drafts.mjs';

type Props={
 drafts:ComposerDraftStore;
 inputRef:RefObject<HTMLTextAreaElement|null>;
 working:boolean;
 sendDisabledReason:string|undefined;
 prominent:boolean;
 onEdit:(text:string)=>void;
 onSend:(alternate?:boolean)=>void;
 attachments:{
  pickDisabled:boolean;
  busy:boolean;
  imageMismatch:boolean;
  onImport:(files:File[])=>void;
  onPreview:(file:ChatAttachmentRef)=>void;
  onRemove:(id:string)=>void;
 };
 followUp?:{
  hint:string;
  queueAllowed:boolean;
  steer?:{allowed:boolean;busy:boolean;title:string;onSteer:()=>void};
  onQueue:()=>void;
  stopControl:ReactNode;
 };
 skillName?:string;
 onClearSkill:()=>void;
 newWorkflow:boolean;
 planningControl:ReactNode;
 workflowControl?:ReactNode;
 modelControl?:ReactNode;
 approvalControl?:ReactNode;
 question?:ReactNode;
};

export default function Composer({drafts,inputRef,working,sendDisabledReason,prominent,onEdit,onSend,attachments,followUp,skillName,onClearSkill,newWorkflow,planningControl,workflowControl,modelControl,approvalControl,question}:Props){
 const text=useSyncExternalStore(drafts.subscribe,drafts.text);
 const owner=useSyncExternalStore(drafts.subscribe,drafts.attachmentOwner);
 const filePicker=useRef<HTMLInputElement>(null);
 const files=drafts.files(),hasText=!!text.trim();
 const canSubmit=!attachments.imageMismatch&&!attachments.busy&&(hasText||files.length>0);
 const steer=followUp?.steer;
 const attachmentReading=t('正在读取附件…');
 const mismatch=t('当前模型仅支持文字，请更换模型或移除图片。');
 const draftBlockedReason=attachments.imageMismatch?mismatch:attachments.busy?attachmentReading:!hasText&&!files.length?t('请输入消息或添加附件。'):undefined;
 return <>
  {skillName!==undefined&&<div className="skill-chip"><span>{t('仅下条消息')} · {skillName}</span><Button variant="icon" size="sm" aria-label={t('移除本条消息技能')} onClick={onClearSkill}>×</Button></div>}
  {newWorkflow&&<Notice compact className="composer-workflow-notice" >{t('下条消息将新建流程；原流程保留。')}</Notice>}
  {attachments.imageMismatch&&<Notice compact severity="warning" className="chat-file-capability">{mismatch}</Notice>}
  <ChatFiles files={files} preview={attachments.onPreview} remove={attachments.onRemove}/>
  <input ref={filePicker} hidden type="file" multiple data-testid="chat-file-picker" onChange={event=>{
   const files=Array.from(event.target.files||[]);event.target.value='';attachments.onImport(files);
  }}/>
  {question}
  <textarea ref={inputRef} aria-keyshortcuts="Enter Shift+Enter" data-guide-target="composer" data-composer-paste={JSON.stringify(owner)} aria-label={t('会话输入框')} aria-busy={working}
   value={text} onChange={event=>onEdit(event.target.value)} placeholder={t('输入消息…')}
   onPaste={event=>{
    if(owner!==drafts.attachmentOwner()){event.preventDefault();return;}
    const files=Array.from(event.clipboardData.files);if(files.length){event.preventDefault();attachments.onImport(files);}
   }}
   onKeyDown={event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.altKey&&!event.nativeEvent.isComposing&&event.keyCode!==229){
     event.preventDefault();if(!event.repeat)onSend(event.ctrlKey||event.metaKey);
    }
   }}/>
  <LoadingState busy={attachments.busy} inline label={attachmentReading}/>
  <div className="composer-bottom" data-follow-up={followUp?true:undefined}>
   <Button variant="icon" size="sm" tooltip={t('添加文本、PDF、Office 文档或图片，也可拖入或粘贴')} type="button" className="chat-file-add" data-testid="chat-file-add"
    aria-label={t('添加文件或图片')} disabled={attachments.busy||attachments.pickDisabled}
    disabledReason={attachments.busy?attachmentReading:t('请先恢复当前对话，输入草稿已保留。')} onClick={()=>filePicker.current?.click()}><Paperclip size={17} aria-hidden="true"/></Button>
   {planningControl}
   {workflowControl}
   {approvalControl&&<div className="composer-permissions">{approvalControl}</div>}
   {modelControl&&<div className="composer-model" data-testid="composer-model-selection">{modelControl}</div>}
   {followUp?<div className="agent-follow-up-actions">
    {steer&&<Button tooltip={steer.title} disabledReason={hasText?steer.title:t('请输入消息后引导。')} data-testid="agent-steer" disabled={!steer.allowed||!hasText} loading={steer.busy} onClick={steer.onSteer}>{t('引导')}</Button>}
    <Button variant={prominent?'primary':'secondary'} tooltip={t('本对话的当前回复完成后发送')} disabledReason={draftBlockedReason||(!followUp.queueAllowed?sendDisabledReason||followUp.hint:undefined)} data-testid="agent-queue" disabled={!followUp.queueAllowed||!canSubmit} onClick={followUp.onQueue}><ListPlus size={15} aria-hidden="true"/>{t('排队')}</Button>
    {followUp.stopControl}
   </div>:<Button variant={prominent?'primary':'secondary'} className="send" aria-label={tr('发送')} tooltip={tr('发送')} disabledReason={sendDisabledReason||draftBlockedReason}
    onClick={()=>onSend()} disabled={!!sendDisabledReason||!canSubmit}><ArrowUp size={17} aria-hidden="true"/></Button>}
  </div>
 </>;
}

export function ComposerNotice({visible,handle}:{visible:boolean;handle:RefObject<((notice:string)=>void)|null>}){
 const [notice,setNotice]=useState('');
 useImperativeHandle(handle,()=>setNotice,[]);
 return visible&&notice?<Notice compact className="agent-send-notice">{notice}</Notice>:null;
}
