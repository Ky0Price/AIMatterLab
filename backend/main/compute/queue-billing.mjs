import {createHash} from 'node:crypto';

const rates='queue-billing-rate',runtimes='queue-billing-runtime',grants='conversation-queue-billing-grant';
const hash=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const owner=scope=>hash(scope.provider,scope.threadId);
const normalized=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
const clean=text=>String(text??'').replace(/```[\s\S]*?(?:```|$)/gu,' ').split('\n').filter(line=>!/^\s*>/.test(line)).join('\n');
const units={gpu_hour:'gpus',cpu_hour:'cpus',node_hour:'nodes',job_hour:null};
const paidWord=/付费|收费|费用|价格|paid|cost|price/iu;
const denyWord=/不可以|(?:先)?(?:不要|别)(?:跑|提交|交|执行|用)|暂停|先停|不用|不能|不许|不准|禁止|不再|撤销|撤回|别用|不要(?:用|使用|提交|付费)|拒绝|do not|don.t use|never use|revoke/iu;
const uncertain=/[?？]|如果|假如|假设|举例|比如|示例|例如|是否|能否|可否|能不能|多少钱|不超过|不高于|预算|only if|unless|hypothetical|example|budget|at most|up to/iu;
const anyCost=/无所谓(?:收费)?(?:价格|费用|成本|价钱)|(?:不(?:用|必)|无需)(?:考虑|管)(?:价格|费用|成本)|不计(?:较)?(?:费用|价格|成本)|不(?:用)?考虑(?:价格|费用|成本)|(?:价格|费用|成本|价钱)无所谓|无所谓(?:价格|费用|成本|价钱)|regardless of (?:the )?(?:price|cost)|(?:price|cost) (?:does not|doesn't) matter/iu;
const permitsPaid=/允许|同意|可以(?:用|使用|上|跑)?|直接(?:用|使用|提交|交|跑)|就用|可(?:用|使用)|use (?:the |a )?paid|(?:allow|authorize|permit)\b/iu;
const standing=/本会话|这(?:个|条)会话|后续|以后|一直|每次|都可以|均可|所有|always|future|this (?:chat|conversation)|all (?:jobs|runs)/iu;
const neutral=/就直接交|就直接提交|无所谓收费价格|无所谓价格|别的|直接交|just|without|regard|不用考虑|不必考虑|无需考虑|就直接交|直接交|就交|付钱|本次|此次|本轮|这次|这个|这批|这条|当前|本会话|会话|该|本|的|在|用|使用|队列|集群|程序|软件|计算|任务|作业|跑|运行|提交|直接|付费|收费|费用|价格|成本|价钱|无所谓|不计较|不计|不用考虑|不考虑|允许|授权|同意|可以|都可以|均可|以后|后续|一直|每次|所有|我|请|就|，|。|[\s,.!！:：、；;“”「」()（）]|\b(?:i|we|you|use|allow|authorize|permit|the|a|this|for|on|in|paid|queue|partition|job|jobs|task|run|runs|submit|directly|now|cost|price|does|not|matter|regardless|of|all|always|future|chat|conversation)\b/giu;
const durations={秒:1,秒钟:1,s:1,second:1,seconds:1,分钟:60,分:60,min:60,mins:60,minute:60,minutes:60,小时:3600,时:3600,h:3600,hr:3600,hrs:3600,hour:3600,hours:3600,天:86400,days:86400,day:86400};
const durationPattern=/(\d+(?:\.\d+)?)\s*(小时|小时数|分钟|秒钟|秒|天|hours?|hrs?|h|minutes?|mins?|seconds?|s|days?)(?![a-z])/giu;
function secondsIn(text){
 return [...normalized(text).matchAll(durationPattern)].map(match=>Number(match[1])*durations[match[2]]);
}
function requestedLimit(text){
 const match=/(?:最长(?:运行|使用|时间)?|最多(?:运行|跑)|运行上限|时限|time limit(?: of)?|at most)\s*(?:为|是|:|：)?\s*(\d+(?:\.\d+)?\s*(?:小时|分钟|秒钟?|天|hours?|hrs?|minutes?|mins?|seconds?|days?))/iu.exec(text);
 return match?secondsIn(match[1])[0]:null;
}
const withdrawal=text=>!uncertain.test(text)&&(/只(?:准|许|能|允许|用|可)(?:使用|用)?免费|free queues? only/iu.test(text)||paidWord.test(text)&&denyWord.test(text.replace(anyCost,'')));
const looksLikeFact=clause=>/单价|每(?:个|块)?(?:GPU|CPU|卡|核|节点)|[元￥$€]|平均(?:耗时|时长|运行)|预计(?:耗时|时长|运行)|小时收费|(?:GPU|CPU|node)[ -]hour|typical runtime/i.test(clause);
function declaration(text,context,review){
 const input=clean(text),labels=[review.queue_target_id,review.queue,context.resource,context.resource_id,review.cluster_id,context.authority_software,...review.engines,...review.engines.flatMap(id=>String(id).split(/[.]/))].map(normalized).filter(Boolean).sort((a,b)=>b.length-a.length);
 if(/\b(?:if|only when)\b|如果|要是|前提|不要|别用|排除|只(?:能|可|允许|限)|预算|不超过|不得/iu.test(input))return null;
 const sentences=input.split(/[。；;\n]/u);const clauses=[];
 for(const sentence of sentences){
  const pieces=sentence.split(/[，,]/u);
  const retained=pieces.filter(piece=>!looksLikeFact(piece)&&!requestedLimit(piece));
  clauses.push(retained.join('，'));
 }
 for(const clause of clauses){
  if(!paidWord.test(clause)||uncertain.test(clause)||withdrawal(input))continue;
  if(!anyCost.test(clause)&&!permitsPaid.test(clause))continue;
  let remaining=normalized(clause);
  for(const label of labels)remaining=remaining.replaceAll(label,' ');
  // Unrecognized queue names, scientific conditions and scope qualifiers
  // need the human's scoped decision. Never discard them to infer permission.
  if(remaining.replace(neutral,'').length)continue;
  return {mode:anyCost.test(clause)?'ignore_cost':'allow',standing:standing.test(clause)||!/(?:本次|这次|这个作业|直接提交|直接交|就(?:提交|交)|just submit|this job|this run|this time)/iu.test(clause),maxSeconds:requestedLimit(input),statement:clause.trim().slice(0,2048)};
 }
 return null;
}
function checkProvidedFacts(text,rate,runtime){
 const source=normalized(text);
 if(rate){
  const currencies={CNY:'人民币|(?<![美欧港日澳加])元|[￥¥]|RMB|CNY',USD:'美元|美金|\\$|USD',EUR:'欧元|€|EUR'};
  const currency=currencies[rate.currency]||rate.currency;
  const value=String(rate.amount).replace('.','\\.');
  const price=new RegExp('(?:^|[^\\d.])'+value+'(?:\\.0+)?\\s*(?:'+currency+')|(?:'+currency+')\\s*'+value+'(?:\\.0+)?(?![\\d.])','iu');
  const dimensions={gpu_hour:/(?:gpu|显卡|卡)\s*[·*\/ -]?\s*(?:每)?(?:小时|时|hours?|hr|h)|每(?:块|张)?卡每小时/iu,
   cpu_hour:/(?:cpu|核)\s*[·*\/ -]?\s*(?:每)?(?:小时|时|hours?|hr|h)|每核每小时/iu,
   node_hour:/(?:节点|node)\s*[·*\/ -]?\s*(?:每)?(?:小时|时|hours?|hr|h)|每节点每小时/iu,
   job_hour:/(?:作业|任务|job)\s*[·*\/ -]?\s*(?:小时|时|hours?|hr|h)|每小时/iu};
  const clauses=source.split(/[，,。；;\n]/u);
  const attested=clauses.some(part=>price.test(part)&&dimensions[rate.unit].test(part)&&
   (rate.unit!=='job_hour'||!/(?:gpu|cpu|节点|node|显卡|每核|每卡)/iu.test(part)));
  if(!attested)throw Error('The user-supplied source does not establish this price, currency and billing unit');
 }
 if(runtime!==undefined&&!source.split(/[，,。；;\n]/u).some(piece=>!requestedLimit(piece)&&!/(?:最多|上限|时限|最大|maximum|time limit|walltime)/iu.test(piece)&&secondsIn(piece).includes(runtime)))throw Error('The user-supplied source does not establish this expected runtime');
}
export function billingResource(resourceId,binding,accountKey){
 if(typeof accountKey==='string'&&/^[a-f0-9]{64}$/.test(accountKey))return hash('scheduler-account',accountKey);
 const host=binding?.hostIdentity;
 return host?.machineId&&Number.isInteger(host.uid)?hash('host-account',host.machineId,host.uid):hash('profile',resourceId);
}
export function computeEstimate(rate,seconds,resources={}){
 const quantity=rate?.unit==='job_hour'?1:rate?.unit==='node_hour'?(Object.hasOwn(resources,'nodes')?resources.nodes:1):resources[units[rate?.unit]];
 const unknowns=[];
 if(!rate)unknowns.push('rate');
 if(!seconds)unknowns.push('expected_seconds');
 if(rate&&(!Number.isSafeInteger(quantity)||quantity<0))unknowns.push('quantity');
 const amount=unknowns.length?null:rate.amount*quantity*seconds/3600;
 if(amount!==null&&!Number.isFinite(amount))throw Error('Queue estimate exceeds numeric range');
 return {amount:amount===null?null:Number(amount.toPrecision(12)),currency:rate?.currency??null,unit:rate?.unit??null,
  quantity:quantity??null,expected_seconds:seconds??null,unknowns,basis:'unit price × requested billing units × expected hours'};
}

/** Facts are reusable on the same resource/account. Permission is owned by the human conversation. */
export function createQueueBilling({catalog,now=Date.now}={}){
 const memory=new Map(),turns=new Map();
 const persistent=catalog?.get&&catalog?.put;
 const get=(kind,id)=>persistent?catalog.get(kind,id):memory.get(kind+id);
 const put=(kind,id,value)=>persistent?catalog.put(kind,id,value):memory.set(kind+id,value);
 const tx=work=>catalog?.transaction?catalog.transaction(work):work();
 function keys(scope,ctx,review){
  const queue=hash(ctx.resource_key,review.queue,review.account??null);
  const task=hash(normalized(ctx.software),normalized(ctx.task_type));
  return {queue,task:hash(queue,task),grant:hash(owner(scope),scope.taskId??null,ctx.resource_id,queue,review.cluster_id,review.queue_target_id,task,[...(review.engines||[])].sort())};
 }
 function note(scope){
  if(!scope.provider||!scope.threadId||typeof scope.text!=='string')return;
  const text=clean(scope.text).slice(0,16000),key=owner(scope);
  const previous=turns.get(key);
  // A resource-selection message can follow an actual user quote. Keep the
  // last pricing or duration statement available to record without re-entry.
  const evidence=looksLikeFact(text)||secondsIn(text).length?text:previous?.evidence;
  turns.set(key,{text,turnId:scope.turnId,evidence});
  const narrower=paidWord.test(text)&&(/只(?:准|能|许|允许|限)|预算|不超过|only if|budget|not exceed/iu.test(text)||requestedLimit(text));
  if(withdrawal(text)||narrower){
   // A withdrawal or a new cap fences in-flight use of earlier permission.
   put(grants,key,{epoch:(get(grants,key)?.epoch??0)+1,restricted:true});
  }
  if(paidWord.test(text)&&(permitsPaid.test(text)||anyCost.test(text))&&!withdrawal(text)){
   put(grants,key+':declaration',{text,turnId:scope.turnId,taskId:scope.taskId??null,epoch:get(grants,key)?.epoch??0});
  }
 }
 function facts(scope,ctx,review,requestKey){
  const k=keys(scope,ctx,review),rate=get(rates,k.queue)?.value??null,hours=get(runtimes,k.task)?.value??null;
  const epoch=get(grants,owner(scope))?.epoch??0;
  const grant=get(grants,k.grant),valid=grant?.epoch===epoch&&grant.version===review.profile_version&&
   (!grant.maxSeconds||review.user_max_seconds!=null&&review.user_max_seconds<=grant.maxSeconds)&&
   (grant.source!=='conversation_confirmation'||(grant.footprint===hash(review.limits,review.conditions)&&grant.leaseId===(ctx.leaseId??null)))&&
   (grant.standing||requestKey&&grant.requestKey===requestKey);
  const estimate=computeEstimate(rate,hours,review.limits);
  const questions=estimate.unknowns.flatMap(key=>key==='rate'?['此队列的单价、币种和计费单位是什么？']:key==='expected_seconds'?['该软件运行同类任务通常需要多久？']:['本次任务申请多少个计费资源？']);
  return {rate,expected_seconds:hours,estimate,questions,authorization:valid?{mode:grant.mode,source:grant.source,standing:grant.standing}:null,
   user_max_seconds:review.user_max_seconds??null,site_max_seconds:review.site_max_seconds??null};
 }
 function record(scope,ctx,review,{rate,expected_seconds,source_text}){
  const turn=turns.get(owner(scope));
  const original=typeof source_text==='string'&&source_text.trim()&&[turn?.text,turn?.evidence].find(candidate=>candidate?.includes(source_text));
  if(!original)throw Error('Use the pricing or runtime supplied by the user in this conversation');
  if(rate===undefined&&expected_seconds===undefined)throw Error('Supply a queue rate or a typical runtime to record');
  if(rate!==undefined&&(!Object.hasOwn(units,rate?.unit)||!Number.isFinite(rate.amount)||rate.amount<0||!/^[A-Z]{3}$/.test(rate.currency)))
   throw Error('Use a nonnegative price, currency and supported billing unit');
  if(expected_seconds!==undefined&&(!Number.isSafeInteger(expected_seconds)||expected_seconds<=0))throw Error('Use positive expected runtime in seconds');
  // Validate the original clause. Quoting just “30 minutes” must not turn a
  // user time limit or a question into a historical average.
  const start=original.indexOf(source_text),end=start+source_text.length;
  if(original.indexOf(source_text,end)!==-1)throw Error('Quote the exact unambiguous user statement');
  const before=original.slice(0,start).split(/[，,。；;\n]/u).at(-1);
  const after=original.slice(end).split(/[，,。；;\n]/u)[0];
  const evidence=before+source_text+after;
  if(/[?？]|不知道|不清楚|未知|不是|并非|假设|比如|例如|hypothetical|unknown|not sure/iu.test(evidence))throw Error('Use a confirmed user-provided rate or expected runtime');
  checkProvidedFacts(evidence,rate,expected_seconds);
  const k=keys(scope,ctx,review),at=now();
  tx(()=>{if(rate!==undefined)put(rates,k.queue,{value:{amount:rate.amount,currency:rate.currency,unit:rate.unit},at});
   if(expected_seconds!==undefined)put(runtimes,k.task,{value:expected_seconds,at});});
  return facts(scope,ctx,review);
 }
 async function authorize(scope,ctx,review,requestKey,ask,guard=()=>{}){
  guard();const key=owner(scope),k=keys(scope,ctx,review);
  const epoch=get(grants,key)?.epoch??0;
  const bound=()=>{guard();if((get(grants,key)?.epoch??0)!==epoch)throw Error('The conversation withdrew its paid queue authorization');};
  let info=facts(scope,ctx,review,requestKey);
  const current=turns.get(key),turn=get(grants,key+':declaration');
  if(current&&withdrawal(current.text))throw Error('The user withdrew paid queue authorization');
  let choice=turn&&turn.epoch===epoch&&turn.taskId===(scope.taskId??null)&&declaration(turn.text,ctx,review);
  if(choice?.maxSeconds&&(review.user_max_seconds==null||review.user_max_seconds>choice.maxSeconds))throw Error('Use the maximum runtime explicitly stated by this conversation: '+choice.maxSeconds+' seconds');
  const claim=turn&&get(grants,hash(key,turn.turnId,'claim'));
  if(info.authorization&&(!choice||claim?.grant===k.grant||get(grants,k.grant)?.turnId===turn.turnId))return {...info,assertCurrent:bound};
  if(claim&&(claim.grant!==k.grant||!choice?.standing&&claim.requestKey!==requestKey))choice=null;
  if(!choice){
   if(get(grants,key)?.restricted&&!turn?.text?.trim())throw Error('The user withdrew paid queue authorization');
   if(!ask||await ask({...review,...info,software:ctx.software,task_type:ctx.task_type})!==true)throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
   choice={mode:'allow',standing:false};
  }
  bound();
  tx(()=>{bound();const prior=turn&&get(grants,hash(key,turn.turnId,'claim'));
   if(choice.statement&&prior&&(prior.grant!==k.grant||!choice.standing&&prior.requestKey!==requestKey))throw Error('Paid queue declaration already belongs to another task');
   if(choice.statement)put(grants,hash(key,turn.turnId,'claim'),{grant:k.grant,requestKey});
   put(grants,k.grant,{mode:choice.mode,standing:choice.standing,requestKey,epoch,version:review.profile_version,footprint:hash(review.limits,review.conditions),leaseId:ctx.leaseId??null,maxSeconds:choice.maxSeconds??null,
    source:choice.statement?'user_message':'conversation_confirmation',turnId:choice.statement?turn.turnId:null,at:now()});});
  info=facts(scope,ctx,review,requestKey);
  return {...info,assertCurrent:bound};
 }
 function userTimeLimit(scope,ctx,review){
  const key=owner(scope),row=get(grants,key+':declaration'),epoch=get(grants,key)?.epoch??0;
  if(row?.epoch===epoch&&row.taskId===(scope.taskId??null))return declaration(row.text,ctx,review)?.maxSeconds??null;
  return null;
 }
 function restriction(scope){const grant=get(grants,owner(scope));return grant?.restricted?grant.epoch:0;}
 function submissionIntent(scope){const text=turns.get(owner(scope))?.text||'';return !withdrawal(text)&&!/[?？]|不要(?:提交|执行)|先别|仅(?:讨论|查看)|do not submit/iu.test(text)&&/提交|交(?:作业|上去)|直接交|submit|launch/iu.test(text);}
 return {note,facts,record,authorize,userTimeLimit,restriction,submissionIntent};
}
