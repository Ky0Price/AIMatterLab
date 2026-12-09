import {directionMaxTokens,directionOutputChars} from '../../agent/sessions/roadmap-direction.mjs';

// Fresh, ephemeral app-server thread. It receives neither a worker lease nor
// conversation context. A fixed output schema is supplied by constrainedRequest.
export async function codexRoadmapDirection({create,executable,installedVersion,authBinding,modelProvider='openai',model,effort,data,signal,assertCurrent}){
 signal.throwIfAborted();assertCurrent();
 if(modelProvider!=='openai')throw Error('Original isolated classifier provider is unavailable');
 const bridge=create();
 let threadId,turnId,completed,answer,outputChars=0,tokenUsageSeen=false,retryErrors=0;
 const done=Promise.withResolvers();void done.promise.catch(()=>{});
 const stop=()=>{bridge.close();done.reject(Error('Isolated interpretation stopped'));};
 const onEvent=({method,params:p={}})=>{
  try{signal.throwIfAborted();assertCurrent();}catch{return stop();}
  if(!threadId||p.threadId!==threadId)return;
  if(method==='error'){
   if(p.willRetry!==true||!turnId||p.turnId!==turnId||p.error?.misalignment!=null||++retryErrors>5)return stop();
   return;
  }
  if(method==='turn/started'){
   if(turnId||typeof p.turn?.id!=='string'||!p.turn.id)return stop();
   turnId=p.turn.id;return;
  }
  // Native turn/start has a schema but no documented max_output_tokens.
  // Stop on excess usage; never accept a result without a bounded readback.
  if(method==='thread/tokenUsage/updated'){
   const usage=p.tokenUsage?.total;
   if(p.turnId!==turnId||!Number.isSafeInteger(usage?.outputTokens)||usage.outputTokens<0||
      usage.reasoningOutputTokens!==undefined&&(!Number.isSafeInteger(usage.reasoningOutputTokens)||usage.reasoningOutputTokens<0)||
      Math.max(usage.outputTokens,usage.reasoningOutputTokens??0)>directionMaxTokens)return stop();
   tokenUsageSeen||=usage.outputTokens>0;
   return;
  }
  if(method==='item/agentMessage/delta'||method.startsWith('item/reasoning/')){
   if(p.turnId!==turnId)return stop();
   outputChars+=typeof p.delta==='string'?p.delta.length:0;
   if(outputChars>directionOutputChars)return stop();
  }
  if(method==='item/completed'&&p.item?.type==='agentMessage'){
   if(p.turnId!==turnId||answer!==undefined||typeof p.item.text!=='string'||p.item.text.length>directionOutputChars)return stop();
   answer=p.item.text;
  }
  if(method==='turn/completed'){
   if(!turnId||p.turn?.id!==turnId||p.turn?.status!=='completed'||typeof answer!=='string'||completed||!tokenUsageSeen||
      p.turn.items?.some(item=>!['agentMessage','reasoning','userMessage'].includes(item.type)))return stop();
   completed=true;done.resolve(answer);
  }
 };
 bridge.on('directionEvent',onEvent);
 bridge.on('event',event=>{if(event.method==='studio/codexDisconnected')done.reject(Error('Isolated interpretation disconnected'));});
 signal.addEventListener('abort',stop,{once:true});
 try{
  await bridge.start(executable,null,{}, {directionOnly:true,installedVersion,authBinding,assertCurrent,signal});
  signal.throwIfAborted();assertCurrent();
  const started=await bridge.request('thread/start',{model},undefined,{assertCurrent});
  threadId=started.thread?.id;
  if(typeof threadId!=='string'||!threadId||started.model!==model||started.modelProvider!==modelProvider)throw Error('Original classifier model or provider differs');
  signal.throwIfAborted();assertCurrent();
  const receipt=await bridge.request('turn/start',{threadId,model,effort,data},undefined,{assertCurrent});
  if(receipt.turn?.items?.some(item=>!['agentMessage','reasoning','userMessage'].includes(item.type)))throw Error('Unexpected isolated classifier tool activity');
  const result=await done.promise;
  if(!turnId||receipt.turn?.id!==turnId)throw Error('Independent classifier turn differs');
  signal.throwIfAborted();assertCurrent();bridge.assertDirectionConnection();return result;
 }finally{signal.removeEventListener('abort',stop);bridge.close();}
}
