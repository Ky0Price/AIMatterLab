// Read scheduler directives from the immutable preview. No shell evaluation.
export function schedulerScriptBilling(script,scheduler){
 const slurm=scheduler==='sbatch',prefix=slurm?'#SBATCH':'#BSUB';
 const options=new Map(),commands=[],unknowns=[];
 let body=false;
 for(const line of script.split(/\r?\n/)){
  const text=line.trim();
  if(!text)continue;
  if(!body&&text.startsWith(prefix)){
   const arg=text.slice(prefix.length).trim(),match=/^(--?[\w-]+)(?:=|\s+)([^\s]+)$/.exec(arg);
   if(!match){if(arg!=='--exclusive')unknowns.push('scheduler_directives');continue;}
   options.set(match[1],match[2].replace(/^["']|["']$/g,''));
  }else if(!text.startsWith('#')){body=true;commands.push(text);}
 }
 const get=(...keys)=>keys.map(key=>options.get(key)).find(value=>value!==undefined);
 const integer=value=>/^\d{1,8}$/.test(value)?Number(value):null;
 const time=get(slurm?'--time':'-W',...(slurm?['-t']:[]));
 let seconds=null;
 if(time){
  const day=slurm&&/^(\d+)-(\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2}))?$/.exec(time);
  const parts=time.split(':').map(integer);
  if(day)seconds=Number(day[1])*86400+Number(day[2])*3600+Number(day[3]||0)*60+Number(day[4]||0);
  else if(parts.length>3||parts.includes(null))unknowns.push('scheduler_time');
  else if(parts.length===1)seconds=parts[0]*60;
  else if(parts.length===3)seconds=parts[0]*3600+parts[1]*60+parts[2];
  else seconds=slurm?parts[0]*60+parts[1]:parts[0]*3600+parts[1]*60;

 }
 const nodes=integer(get('--nodes','-N')),tasks=integer(get(slurm?'--ntasks':'-n','-n')),cpus=integer(get('--cpus-per-task','-c'));
 const requested=get('--gpus','-G'),perNode=get('--gpus-per-node','--gres'),lsfGpu=get('-gpu');
 const gpuCount=value=>integer(value?.split(':').at(-1));
 const gresCount=value=>{
  let total=0;
  for(const entry of value.split(',')){
   const [kind,...parts]=entry.split(':');
   if(kind!=='gpu')continue;
   const count=integer(parts.at(-1));
   if(count==null)return null;
   total+=count;
  }
  return total;
 };
 const perNodeCount=options.has('--gpus-per-node')?gpuCount(perNode):perNode?gresCount(perNode):null;
 const gpus=requested?gpuCount(requested):perNodeCount===0?0:perNode&&nodes&&perNodeCount!=null?perNodeCount*nodes:lsfGpu&&/^num=\d+(?:\/job)?$/.test(lsfGpu)?integer(lsfGpu.slice(4).split('/')[0]):null;
 const programs=commands.filter(line=>! /^(?:set|module|source|export|cd|ulimit|umask|echo|printf|\.)\s/.test(line))
  .map(line=>/^(?:exec\s+)?(?:srun\s+)?([\w./+-]+)(?:\s|$)/.exec(line)?.[1]?.split('/').at(-1));
 return {queue:get(slurm?'--partition':'-q',...(slurm?['-p']:[])),account:get(slurm?'--account':'-P',...(slurm?['-A']:[])),
  gpus:Number.isSafeInteger(gpus)?gpus:null,cpus:tasks&&cpus?tasks*cpus:!slurm?tasks:null,nodes,script_max_seconds:seconds,
  software:programs.length===1?programs[0]:null,unknowns};
}
