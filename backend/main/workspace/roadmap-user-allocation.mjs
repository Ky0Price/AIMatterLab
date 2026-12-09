// Allocation clauses in the original human message. No scheduler or project
// permission is inferred from these numbers. Keep an upper bound distinct from
// a requested setting; a scientific temperature or estimated duration is neither.
const natural=(value,minimum)=>Number.isSafeInteger(value)&&value>=minimum&&value<=2147483647;
const timeUnits={s:1,sec:1,secs:1,second:1,seconds:1,'秒':1,m:60,min:60,mins:60,minute:60,minutes:60,'分':60,'分钟':60,h:3600,hr:3600,hrs:3600,hour:3600,hours:3600,'小时':3600};
// The deployment UI labels the scheduler field MiB. Accept legacy MB as
// that existing UI unit; IEC units are exact. Decimal GB/TB are not GiB/TiB.
const memoryUnits={mb:1,mib:1,gb:1e9/1048576,gib:1024,tb:1e12/1048576,tib:1048576};
const convert=(digits,factor)=>{
 const [whole,fraction='']=digits.split('.');
 // Bound text arithmetic and never round a limit upward due to binary floats.
 if(whole.length+fraction.length>24)return null;
 const scale=10n**BigInt(fraction.length);
 const denominator=BigInt(Number.isInteger(factor)?1:1048576)*scale;
 const numerator=BigInt(whole+fraction)*BigInt(Number.isInteger(factor)?factor:factor*1048576);
 return {whole:Number(numerator/denominator),exact:numerator%denominator===0n};
};
const digit='(\\d+(?:\\.\\d+)?)';
const units=table=>'('+Object.keys(table).sort((a,b)=>b.length-a.length).join('|')+')';
const names={cpus:'cpu\\s*cores?|cpus?|cores?|核(?:\\s*cpu)?|个\\s*cpu(?:\\s*核)?',gpus:'gpus?|(?:个|张|块)\\s*(?:gpu|显卡)',
 memory_mb:'memory|ram|内存',max_seconds:'wall[ -]?time|time limit|maximum runtime|runtime limit|运行(?:时限|时间上限|时长上限)|墙钟(?:上限|时限|时间|时长)?|最长(?:运行)?(?:时间|时长)|时限'};
const fields=Object.keys(names);
const typedKey=/^(cluster_id|queue_target_id|cpus|gpus|memory_mb|max_seconds)\s*[:=]/iu;
const cap='(?:up to|at most|no more than|not (?:more than|exceed(?:ing)?)|maximum(?: of)?|max(?:imum)?\\.?|不超过|不多于|至多|最多|上限(?:为)?|以内|≤)';
const capTail=new RegExp(cap+'(?:\\s+(?:of|is))?$','iu');
const divider='(?:\\s*(?::|=|为|是|of)\\s*|\\s+)';
const afterName='(?:'+divider+'|(?<=\\p{Script=Han}))';
const ceilSuffix=/(?:以内|以下|为上限|上限|\s+(?:at most|max(?:imum)?))$/iu;
const header=/^(?:(resource (?:limits|caps)|资源(?:上限|限额))|(resources?|allocation|运行资源|(?:本次)?资源(?:申请|设置)?|配置))\s*[:：]\s*/iu;
const lead=/^(?:please\s+)?(?:(?:use|allocate|request|limit to)\s+|(?:请)?(?:本次)?(?:使用|申请|分配|限制在|用)\s*)/iu;
const partSplit=/[,，、](?:\s*and\s+)?|\s+(?:and|with)\s+|\s*(?:以及|及)\s*/iu;


function item(text,inheritedCap){
 const typed=/^(cluster_id|queue_target_id|cpus|gpus|memory_mb|max_seconds)\s*[:=]\s*([\w.-]+)$/iu.exec(text);
 if(typed){
  const [,raw,value]=typed,key=raw.toLowerCase();
  if(key.endsWith('_id'))return {key,value};
  return {key,value:/^\d+$/u.test(value)?Number(value):NaN,upper:inheritedCap||key==='max_seconds'};
 }
 let value=text.trim(),upper=inheritedCap;
 function stripCap(){
  const left=new RegExp('^'+cap+'\\s*','iu').exec(value),right=ceilSuffix.exec(value);
  if(left||right){upper=true;value=value.slice(left?.[0].length??0,right?.index??value.length).trim();}
 }
 stripCap();
 for(const key of fields){
  const name=names[key],kind=key==='max_seconds'?timeUnits:key==='memory_mb'?memoryUnits:null;
  const prefixed=new RegExp('^('+name+')'+afterName+'(?=\\d|'+cap+')','iu').exec(value);
  let amount=value;
  if(prefixed){
   value=value.slice(prefixed[0].length);stripCap();amount=value;
   if(/^(?:maximum|longest|最长)|上限$/iu.test(prefixed[1]))upper=true;
  }
  const quantity=kind?digit+'\\s*'+units(kind):digit;
  const label=kind?'(?:\\s*(?:of\\s+)?(?:'+name+'))?':'\\s*(?:'+name+')';
  const match=new RegExp('^'+quantity+(prefixed&&!kind?'(?:'+label+')?':label)+'$','iu').exec(amount);
  if(!match){if(prefixed)return {key,value:NaN};continue;}
  // A bare duration may be a scientific input; only a walltime-labeled
  // quantity (or one explicitly capped in an allocation clause) is a bound.
  if(key==='max_seconds'&&!prefixed&&!upper&&!new RegExp('(?:'+name+')$','iu').test(amount))continue;
  const converted=convert(match[1],kind?kind[match[2].toLowerCase()]:1);
  return {key,value:converted&&(upper||converted.exact)?converted.whole:NaN,upper};
 }
 const key=typedKey.exec(text)?.[1].toLowerCase()??fields.find(key=>new RegExp('^(?:'+names[key]+')\\s*[:=]','iu').test(text));
 return key?{key,value:NaN}:null;
}

/** Returns null for non-allocation prose. A recognized but ambiguous allocation
 * stays in the original send and is reported, never silently treated as absent. */
export function roadmapAllocationClause(text){
 const heading=header.exec(text),verb=lead.exec(text);
 const list=text.slice(heading?.[0].length??verb?.[0].length??0).split(partSplit).map(s=>s.trim());
 const entries=list.map(part=>item(part,!!heading?.[1]));
 
 return heading||entries.some(Boolean)?entries:null;
}

// Check evidence against the untouched message before normalizing numeric syntax.
// These are deployment field labels, never action/intent keywords. A visibly
// labeled setting cannot disappear from a positive reply (including bad units).
const labeledSetting=/(?:\b(?:cluster_id|queue_target_id|cpus|gpus|memory_mb|max_seconds|wall[ -]?time|time limit|memory|ram|resource (?:limits|caps)|resources|allocation|queue(?: target)?|account|billing(?: limit)?|qos|cost limit|budget)\b|墙钟(?:上限|时限|时间|时长)?|内存|运行时限|运行资源|资源(?:上限|限额|申请|设置)|队列(?:环境)?|计费账号|费用上限)\s*[:=：＝]/giu;
const adjacentWord=/[\p{L}\p{N}_.-]/u;
const sentenceStop=/[。；！？!?;\r\n]|\.(?=\s|$)/u;
const incompleteNumber=/^(?:\s*(?:\.\d|±|\d|or\b|to\b|through\b|~|–|—|\/|或|至|到))/iu;
export function roadmapAllocationEvidence(original,evidence){
 const spans=[],parsed=[];
 for(const text of evidence){
  const start=original.indexOf(text),end=start+text.length;
  if(start<0||original.indexOf(text,start+1)!==-1||text!==text.trim()||
     adjacentWord.test(original[start-1]??'')&&adjacentWord.test(text[0])||
     adjacentWord.test(original[end]??'')&&adjacentWord.test(text.at(-1))&&(original[end]!=='.'||!!original[end+1]&&!/\s/u.test(original[end+1]))||
     spans.some(span=>start<span.end&&span.start<end))throw Error('Allocation evidence is not an exact unambiguous original excerpt');
  const normalizedText=text.normalize('NFKC');
  const items=roadmapAllocationClause(normalizedText);
  if(items?.some(entry=>entry?.key.endsWith('_id')&&normalizedText!==text))throw Error('Target identifiers must not be normalized');
  if(!items)throw Error('Unsupported original deployment setting');
  const prefix=original.slice(0,start).split(sentenceStop).at(-1).normalize('NFKC').trim();
  const after=original.slice(end,end+48).split(sentenceStop)[0].normalize('NFKC').trimStart();
  if(header.exec(prefix)?.[1]||capTail.test(prefix)||incompleteNumber.test(after)||
     /^(?:以内|以下|为上限|上限|at most\b|maximum\b)/iu.test(after))throw Error('Allocation evidence omits a ceiling qualifier');
  spans.push({start,end});parsed.push(items);
 }
 // NFKC is not used for the human witness or offsets. Also check each
 // normalized chunk independently so a full-width typed label cannot be lost.
 const normalized=original.normalize('NFKC');
 for(const match of original.matchAll(labeledSetting))if(!spans.some(({start,end})=>start<=match.index&&end>match.index+match[0].length))
  throw Error('A labeled original setting was not accounted for');
 const actualCount=[...normalized.matchAll(labeledSetting)].length;
 const checkedCount=evidence.reduce((n,text)=>n+[...text.normalize('NFKC').matchAll(labeledSetting)].length,0);
 if(actualCount!==checkedCount)throw Error('A normalized original setting was not accounted for');
 return userRoadmapAllocation(parsed);
}

export function userRoadmapAllocation(clauses){
 const fields=Object.create(null),upper=Object.create(null),issues=new Set();
 for(const entries of clauses)for(const entry of entries){
  if(!entry){issues.add('unrecognized allocation item');continue;}
  const {key,value}=entry;
  if(!key.endsWith('_id')&&!natural(value,key==='gpus'?0:1)||key.endsWith('_id')&&!/^[A-Za-z0-9][\w.-]{0,127}$/u.test(value)){
   issues.add(key);continue;
  }
  if(Object.hasOwn(fields,key)&&(fields[key]!==value||!!upper[key]!==!!entry.upper)){issues.add(key);continue;}
  fields[key]=value;if(entry.upper)upper[key]=true;
 }
 if(issues.size)throw Object.assign(Error('请一次核对这些含糊的运行资源或单位 / Clarify these allocation values or units: '+[...issues].join(', ')),{operationNotStarted:true});
 return {...fields,upper};
}
