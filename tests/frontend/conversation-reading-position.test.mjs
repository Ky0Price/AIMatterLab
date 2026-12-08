import test from 'node:test';
import assert from 'node:assert/strict';
import {agentHarness,conversation,memoryStorage} from '../helpers/agent-hooks.mjs';
import {captureHistoryPrepend,createReadingPositions,readingKey,restoreHistoryPrepend} from '../../frontend/features/conversations/reading-position.mjs';

function viewport(){
 const writes=[],node={scrollTop:0,clientHeight:400,scrollHeight:10000,items:[],getBoundingClientRect:()=>({top:15}),
  querySelectorAll:()=>node.items,querySelector:()=>node.items[0],
  scrollTo({top}){node.scrollTop=Math.max(0,Math.min(top,node.scrollHeight-node.clientHeight));writes.push(node.scrollTop);}};
 const item=(messageId,turnId,top)=>({dataset:{messageId,turnId},offset:top,getBoundingClientRect(){const y=15+this.offset-node.scrollTop;return {top:y,bottom:y+75};}});
 return {node,writes,item};
}

test('prepends anchor to the latest viewport, preserving the user offset and existing native anchoring',()=>{
 const {node,writes,item}=viewport();
 node.items=[item('same-item','earlier-turn',10),item('same-item','reading-turn',1210)];
 node.scrollTop=400; // user clicked to request more history here
 node.scrollTop=1230; // the user moved while the page was in flight
 const sample=captureHistoryPrepend(node);
 assert.equal(sample.sample.turnId,'reading-turn');assert.equal(sample.sample.offset,-20);
 node.scrollHeight+=3000;
 for(const row of node.items)row.offset+=3000;
 assert.equal(restoreHistoryPrepend(node,sample),true);assert.deepEqual(writes,[4230]);
 const next=captureHistoryPrepend(node);node.scrollHeight+=1800;
 for(const row of node.items)row.offset+=1800;
 node.scrollTop+=1800; // native anchoring already applied before the layout effect
 assert.equal(restoreHistoryPrepend(node,next),false);assert.deepEqual(writes,[4230]);
});

test('saved reading position is scoped to provider/thread and restores by rendered item and offset',()=>{
 const {node,item}=viewport(),storage=memoryStorage(),positions=createReadingPositions(()=>storage);
 const key=readingKey('codex','old-chat');node.items=[item('reading','turn-42',1210)];node.scrollTop=1230;
 positions.save(key,node,false);
 const reopened=createReadingPositions(()=>storage);node.items[0].offset+=800;node.scrollTop=900;
 assert.equal(reopened.restore(key,node),false);assert.equal(node.scrollTop,2030);
 assert.equal(reopened.read(readingKey('deepseek','old-chat')),null);
 assert.equal(reopened.read(readingKey('codex','other-chat')),null);
});

test('manual downward movement during a stream is not overwritten, and reaching the end resumes follow',async()=>{
 const chat=conversation('codex','long-history'),storage=memoryStorage(),{node,writes,item}=viewport();
 const reading=readingKey(chat.provider,chat.threadId),positions=createReadingPositions(()=>storage);
 node.items=[item('saved-1','turn-42',1210),item('saved-2','turn-43',2090)];node.scrollTop=1230;positions.save(reading,node,false);node.scrollTop=0;
 const h=agentHarness({storage,props:{sessionSelection:{nonce:'restored',conversation:chat}}});
 const log=()=>h.find(n=>n.props?.className==='chat-scroll');log().props.ref.current=node;
 const stream=delta=>h.emit({provider:'codex',method:'item/agentMessage/delta',params:{threadId:chat.threadId,itemId:'text',delta}});
 try{
  await h.flush();assert.equal(node.scrollTop,1230);
  writes.length=0;node.scrollTop=2100;
  // React gets a streamed update before Chromium's next scroll event.
  stream('first growth');await h.flush();assert.equal(node.scrollTop,2100);assert.deepEqual(writes,[]);
  log().props.onScroll();await h.flush();assert.equal(createReadingPositions(()=>storage).read(reading).turnId,'turn-43');
  node.scrollTop=9590;log().props.onWheel({currentTarget:node,deltaY:100,deltaMode:0});
  node.scrollTop=9600;node.scrollHeight+=600;
  stream('growth between native wheel and scroll');await h.flush();assert.equal(node.scrollTop,10200);
  log().props.onScroll();await h.flush();assert.equal(node.scrollTop,10200);
  node.scrollHeight+=550;stream('more after resuming');await h.flush();assert.equal(node.scrollTop,10750);
  assert.throws(()=>h.find(n=>n.props?.['data-testid']==='agent-new-messages'));
 }finally{h.unmount();}
});
