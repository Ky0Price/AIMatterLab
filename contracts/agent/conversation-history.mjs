import {visibleUserText} from './user-message.mjs';
import {redactTranscriptText} from './transcript-sanitizer.mjs';
import {attachmentOffset} from './chat-attachments.mjs';

const toolReceiptStatuses=new Set(['completed','failed','interrupted','cancelled','canceled','blocked','notStarted','unknown','submitted']);
const pendingToolStatuses=new Set(['proposed','pending','inProgress','in_progress','running']);

export function pendingToolResult(status){return status==null||pendingToolStatuses.has(status);}
export function keepToolReceipt(saved,incoming){return toolReceiptStatuses.has(saved)&&pendingToolResult(incoming);}

export function conversationText(item){
 if(item?.type==='userMessage'){
  const content=Array.isArray(item.content)?item.content:[{type:'text',text:item.text}];
  const text=visibleUserText(content),offset=attachmentOffset(text);
  return text.startsWith('[AIMatterLab scheduled service notification ')?'':redactTranscriptText(offset<0?text:text.slice(0,offset).trimEnd());
 }
 if(['agentMessage','serviceMessage'].includes(item?.type)&&typeof item.text==='string')return redactTranscriptText(item.text);
 return '';
}

export function historyTextItem(item){
 return ['userMessage','agentMessage','serviceMessage','plan','contextCompaction'].includes(item?.type);
}

export function conversationTurnTitle(text){
 const title=text.replace(/[\s\x00-\x1f\x7f]+/g,' ').trim();
 return title.length<=120?title:title.slice(0,120).replace(/[\ud800-\udbff]$/,'').trimEnd()+'…';
}
