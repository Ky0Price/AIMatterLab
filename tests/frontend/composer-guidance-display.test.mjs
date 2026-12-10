import test from 'node:test';
import assert from 'node:assert/strict';
import {roadmapComposerGuidance,visibleUserText} from '../../contracts/agent/user-message.mjs';
import {attachmentHeader} from '../../contracts/agent/chat-attachments.mjs';
import {conversationText} from '../../contracts/agent/conversation-history.mjs';
import {messageForItem,replayMessages} from '../../frontend/features/conversations/message-mapping.mjs';

const text=value=>({type:'text',text:value});
const item=(...content)=>({id:'native-user',type:'userMessage',content});
const projections=value=>[messageForItem(value).text,replayMessages([{id:'turn',items:[value]}])[0].text,conversationText(value)];

test('a native multi-block echo retains the original request, values, quotes and real attachment reference',()=>{
 const original='请生成计算流程。温度 350 K，保持原始运行参数。\n[AIMatterLab composer action] 是我引用的标题。';
 const file={id:'00000000-0000-0000-0000-000000000004',name:'scientific-input.in',kind:'text',mimeType:'text/plain',size:37};
 const value=item(text(original),text(attachmentHeader+'\n'+JSON.stringify([file])+'\n'),text(roadmapComposerGuidance));
 assert.deepEqual(projections(value),[original,original,original]);
 assert.deepEqual(messageForItem(value).files,[file]);
 assert.deepEqual(replayMessages([{id:'turn',items:[value]}])[0].files,[file]);
 assert.match(value.content.at(-1).text,/submit_calculation_workflow/);
});

test('ordinary and legacy flattened text are not searched and cut at a composer marker',()=>{
 for(const original of ['普通消息：选用输入值 0.25。','[AIMatterLab composer action] 我写的原话',roadmapComposerGuidance,'原文\n\n'+roadmapComposerGuidance]){
  assert.deepEqual(projections(item(text(original))),[original,original,original]);
 }
 assert.equal(visibleUserText([text('原文'),text(roadmapComposerGuidance)],{hideComposerGuidance:false}),'原文\n'+roadmapComposerGuidance);
 const quote='[AIMatterLab composer action] The original composer send delegates one whole-workflow submission only. 我引用这句话。';
 assert.deepEqual(projections(item(text('原文'),text(quote))),Array(3).fill('原文\n'+quote));
});
