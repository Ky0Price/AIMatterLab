import {isAlias,isMap,isScalar,isSeq,parseDocument,stringify} from 'yaml';
import inventory from '../../../contracts/tools/magus-native-inventory.json' with {type:'json'};
import stageContract from '../../../contracts/tools/magus-stage-chain.json' with {type:'json'};
import external from '../../../contracts/tools/magus-external-programs.json' with {type:'json'};

export const YAML_LIMIT=256*1024;
export const draftKey=(scope,operation)=>JSON.stringify(['magus-authored-input',scope,operation]);
export const emptyDraft=()=>({text:'',editing:null,paths:{},number:10,mode:'',pool:false});
export const isMagusAuthoringOperation=op=>['generate','calculate','search'].includes(op);
export const starter=(operation)=>operation==='calculate'?'':[
 'structureType: bulk','formulaType: fix',...(operation==='search'?['initSize: 20','popSize: 20','numGen: 10']:[]),'',
].join('\n');

// Small authoring examples based on the existing registered queue recipe fixtures.
// Selecting an example is explicit; EMT is never chosen on a blank task.
const sampleGeometry='structureType: bulk\nformulaType: fix\nsymbols: [Al]\nformula: [1]\nmin_n_atoms: 4\nmax_n_atoms: 4\nspacegroup: [1]\nvolRatio: 3\ndRatio: 0.6\n';
const sampleEmt='MainCalculator:\n  calculator: emt\n  jobPrefix: EMT\n  mode: serial\n  maxStep: 2\n  relaxLattice: false\n';
export const example=(operation)=>operation==='calculate'?sampleEmt:sampleGeometry+(operation==='search'?'initSize: 4\npopSize: 4\nnumGen: 1\nsaveGood: 1\n'+sampleEmt:'');

/** Never dereference custom tags or expand arbitrary aliases to display a form. */
export function inspectYaml(text){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>YAML_LIMIT)return {error:'size'};
 let doc;
 try{doc=parseDocument(text,{uniqueKeys:true,schema:'core'});}catch(error){return {error:'syntax',message:String(error?.message??error)}; }
 let legacyTuple=false;
 if(doc.errors.length){
  // PyYAML examples use implicit tagged tuple keys. Normalize only the read-only view;
  // preserve the original bytes, and never use shifted AST offsets to patch them.
  const explicit=text.replace(/^([ \t]*)!!python\/tuple (\[[^\r\n]*?\])(?=:[ \t])/gm,'$1? !!python/tuple $2\n$1');
  if(explicit!==text){const parsed=parseDocument(explicit,{uniqueKeys:true,schema:'core'});if(!parsed.errors.length){doc=parsed;legacyTuple=true;}}
 }
 if(doc.errors.length)return {error:'syntax',message:doc.errors[0].message};
 if(doc.contents!=null&&!isMap(doc.contents))return {error:'mapping'};
 return {doc,...legacyTuple?{legacyTuple:true}:{}};
}
function valueOf(node,depth=0){
 if(node===null)return null;
 if(node===undefined)return undefined;
 if(depth>6||isAlias(node)||node.tag)return undefined;
 if(isScalar(node))return node.value;
 if(isSeq(node)&&node.items.length<=256)return node.items.map(item=>valueOf(item,depth+1));
 return undefined;
}
export const fieldValue=(doc,key)=>valueOf(doc?.getIn(Array.isArray(key)?key:[key],true));

// Patch only specified nodes. Preserve all untouched keys even when the form cannot display them.
// An alias or tagged value is edited in YAML, never implicitly through the GUI.
function canReplace(node){
 if(node==null)return true;
 if(isAlias(node)||node.tag||node.anchor)return false;
 return isScalar(node)||isSeq(node)&&node.items.every(canReplace);
}
function hasInnerComments(node){return isSeq(node)&&node.items.some(n=>n?.comment||n?.commentBefore||hasInnerComments(n));}
const lineStart=(text,offset)=>text.lastIndexOf('\n',offset-1)+1;
const lineEnd=(text,offset)=>{const e=text.indexOf('\n',offset);return e<0?text.length:e+1;};
// Keep inserted multiline scalar/list values on a single YAML source line.
const containsLineBreak=value=>typeof value==='string'?/[\r\n]/.test(value):value&&typeof value==='object'&&Object.values(value).some(containsLineBreak);
const yamlValue=value=>containsLineBreak(value)?JSON.stringify(value):stringify(value,{collectionStyle:'flow',lineWidth:0,compat:'yaml-1.1'}).trim();
function patchOne(text,doc,path,value){
 let map=doc.contents, pair=null, missing=0;
 for(;missing<path.length;missing++){
  if(!map)break;
  if(!isMap(map)||map.tag||map.anchor)return;
  pair=map.items.find(p=>isScalar(p.key)&&p.key.value===path[missing]);
  if(!pair)break;
  if(missing<path.length-1)map=pair.value;
 }
 const splice=(from,to,data)=>text.slice(0,from)+data+text.slice(to);
 const eol=text.includes('\r\n')?'\r\n':'\n';
 if(missing===path.length){
  const old=pair.value;
  if(!canReplace(old))return;
  if(JSON.stringify(valueOf(old))===JSON.stringify(value)&&value!==undefined)return text;
  if(value===undefined){
   if(map.flow||hasInnerComments(old)||pair.key.comment||old?.comment)return;
   const start=lineStart(text,pair.key.range[0]);
   if(text.slice(start,pair.key.range[0]).trim())return;
   const finish=old?.range?.[2]??pair.key.range[2];
   return splice(start,text[finish-1]==='\n'?finish:lineEnd(text,finish),'');
  }
  if(!old?.range||hasInnerComments(old))return;
  const [start,end]=old.range;
  const chunk=text.slice(start,end);
  const trailing=chunk.endsWith('\r\n')?'\r\n':chunk.endsWith('\n')?'\n':'';
  const rendered=yamlValue(value);
  return splice(start,end,(start===end&&text[start-1]===':'?' ':'')+rendered+trailing);
 }
 if(value===undefined)return text;
 // If an intermediate mapping is missing, insert that branch without rewriting its siblings.
 if(!map&&missing>0)return;
 const field=path[missing];
 const rendered=yamlValue(path.slice(missing+1).reduceRight((a,k)=>({[k]:a}),value));
 const entry=`${field}: ${rendered}`;
 if(!map){
  const end=text.length;
  return splice(end,end,(end&&!text.endsWith('\n')?eol:'')+entry+eol);
 }
 if(map.flow){
  const close=map.range[1]-1;
  if(text[close]!=='}')return;
  const body=text.slice(map.range[0]+1,close), prefix=map.items.length&&!body.trimEnd().endsWith(',')?', ':map.items.length?' ':'';
  return splice(close,close,prefix+entry);
 }
 const first=map.items[0]?.key?.range?.[0];
 if(first===undefined)return;
 const indent=text.slice(lineStart(text,first),first);
 if(indent.trim())return;
 const end=map.range[1];
 return splice(end,end,(text[end-1]!=='\n'?eol:'')+indent+entry+eol);
}
export function patchYaml(text,changes){
 let view=inspectYaml(text);if(!view.doc)return view;if(view.legacyTuple)return {error:'complex'};
 for(const [key,value] of changes){
  const path=Array.isArray(key)?key:[key];
  const next=patchOne(text,view.doc,path,value);
  if(next===undefined)return {error:'complex'};
  if(next===text)continue;
  view=inspectYaml(next);
  if(!view.doc||value!==undefined&&JSON.stringify(fieldValue(view.doc,path))!==JSON.stringify(value))return {error:'complex'};
  text=next;
 }
 return {text};
}

export function composition(doc){
 const symbols=fieldValue(doc,'symbols'); const formula=fieldValue(doc,'formula');
 const mode=fieldValue(doc,'formulaType')??'fix';
 const matrix=mode==='var'?formula:(formula===undefined?undefined:[formula]);
 const plain=(symbols===undefined||Array.isArray(symbols)&&symbols.every(v=>typeof v==='string'))&&
  (matrix===undefined||Array.isArray(matrix)&&matrix.every(row=>Array.isArray(row)&&row.every(n=>typeof n==='number')));
 const names=Array.isArray(symbols)?symbols:[];
 return {mode,names:plain?names:[],matrix:plain&&matrix?.length?matrix:[names.map(()=>1)],plain};
}
export function warnings(operation,doc,draft){
 const c=composition(doc), keys=[];
 if(operation!=='calculate'){
  if(!c.names.length||c.names.some(v=>!/^[A-Z][a-z]?$/.test(v))||new Set(c.names).size!==c.names.length)keys.push('elements');
  if(c.matrix.some(row=>row.length!==c.names.length||!row.some(n=>n>0)||row.some(n=>!Number.isSafeInteger(n)||n<0)))keys.push('ratios');
  const min=fieldValue(doc,'min_n_atoms'),max=fieldValue(doc,'max_n_atoms');
  if(typeof min==='number'&&typeof max==='number'&&min>max)keys.push('atoms');
 }
 if(operation==='calculate'&&!draft.paths['structures.traj'])keys.push('structures');
 if(operation!=='generate'&&!fieldValue(doc,['MainCalculator','calculator']))keys.push('calculator');
 if(operation==='search'&&['initSize','popSize','numGen'].some(k=>!fieldValue(doc,k)))keys.push('population');
 if(draft.pool&&!draft.paths['formula-pool.txt'])keys.push('pool');
 return keys;
}

export function parseGroups(input,max=235){
 const raw=input.trim();if(!raw)return {value:undefined};
 const values=[];
 for(const token of raw.split(/[,，]/)){
  const m=/^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(token.trim());
  if(!m)return {error:'syntax'};
  const lo=Number(m[1]),hi=m[2]===undefined?lo:Number(m[2]);
  if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||lo<1||hi>max||lo>hi||lo!==hi&&hi>230)return {error:'range'};
  values.push(lo===hi?lo:`${lo}-${hi}`);
 }
 return {value:values.length===1?values[0]:values};
}
export function groupText(value){return (Array.isArray(value)?value:[value]).map(v=>typeof v==='string'||typeof v==='number'?v:'').join(', ');}
export const optimizers=['bfgs','lbfgs','fire','gpmin','bfgsline','scipyfminbfgs','scipyfmincg'];
// These interfaces implement the training/selection workflow, not just energy/force evaluation.
export const activeMethods=['dp-otf','mace','mattersim','nep','mtp','mtp2','mtp-lammps'];
export function methodsForRole(role,search){
 return role==='MLCalculator'?activeMethods.filter(token=>Object.hasOwn(methods,token)):
  Object.keys(methods).filter(token=>!activeMethods.includes(token)&&(!search||token!=='xtb'));
}
export const connectors=Object.keys(inventory.connectors);
export const stageProfiles=stageContract.profiles;
const fixedFiles={
 'mace-noselect':['mace_setting.yaml'],'mace-cluster':['mace_setting.yaml'],'mattersim-noselect':['mattersim_setting.yaml'],
 'mattersim':['mattersim_setting.yaml','msim_train.txt'],'mace':['mace_setting.yaml'],'quip':['quip.yaml'],
 'dp-noselect':['model.yaml'],lj:['lj.yaml'],dftb:['dftb.yaml'],
};
const specialStages={chgnet:'CHG','mattersim-noselect':'MSIM',mattersim:'MSIM',espresso:'QE',dftb:'TB',ani:'ANI',confine:'Confine',castep:'Castep',gulp:'Gulp',siesta:'SIESTA','mtp-noselect':'MTP','dp-noselect':'DP'};
const names={mace:'MACE','mace-noselect':'MACE','mace-cluster':'MACE',mattersim:'MatterSim','mattersim-noselect':'MatterSim',chgnet:'CHGNet',m3gnet:'M3GNet',miao:'HotPP / MiaoNet',dp:'DeePMD','dp-noselect':'DeePMD','dp-otf':'DeePMD','mtp-noselect':'MTP',dftb:'DFTB+',espresso:'Quantum ESPRESSO',kim:'OpenKIM',KIM:'OpenKIM'};
const nativeMethods=Object.fromEntries(Object.keys(inventory.calculators).map(token=>[token,{label:names[token]??token.toUpperCase(),token,stage:specialStages[token]??token.split('-')[0].toUpperCase(),files:[]}]));
export function calculatorFiles(token,stage){
 if(typeof stage!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}$/.test(stage))return [];
 const method=Object.hasOwn(methods,token)?methods[token]:undefined;if(!method)return [];
 const known=method.files.map(f=>f.split('/').at(-1));
 const extra=Object.values(external.calculator_files[token]??{}).map(f=>f.split('/').at(-1));
 return [...new Set([...known,...extra,...fixedFiles[token]??[]])].map(f=>`inputFold/${stage}/${f}`);
}

// Explicit program inputs, not generated structures or model/PAW files.
export function stageInputFiles(token,stage,search,mode){
 const listed=calculatorFiles(token,stage);
 if(typeof stage!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}$/.test(stage))return listed;
 const scf=!search&&mode==='scf';
 const names=['vasp','vaspc','confine'].includes(token)?['INCAR','KPOINTS']:['qe','espresso'].includes(token)?[...(search?['pw.relax','pw.scf']:[scf?'pw.scf':'pw.relax']),'species.UPF']:
  token==='abacus'?['INPUT']:token==='gulp'?['goption.relax','goption.scf']:token==='mace'?['mace_train.yaml']:token==='lammps'?[scf?'in.scf':'in.relax']:[];
 return [...new Set([...listed,...names.map(name=>`inputFold/${stage}/${name}`)])];
}

// Common presets match existing program-specific MAGUS adapters. The selected
// activation remains the authority for exact stage names and additional input files.
export const methods={
 ...nativeMethods,
 emt:{label:'EMT',token:'emt',stage:'EMT',files:['inputFold/EMT/emt.yaml'],fixtures:{'inputFold/EMT/emt.yaml':'{}\n'}},
 'nep-noselect':{label:'NEP（不筛选）',token:'nep-noselect',stage:'NEP',files:['inputFold/NEP/nep.txt']},
 vasp:{label:'VASP',token:'vasp',stage:'VASP',files:['inputFold/VASP/INCAR'],note:'VASP 的赝势和其他模板以所选环境及作业审阅为准。'},
 qe:{label:'Quantum ESPRESSO',token:'qe',stage:'QE',files:[],note:'所需计算模板和 UPF 赝势由所选 QE 方法指定。'},
 tblite:{label:'TBLite（紧束缚）',token:'tblite',stage:'TB',files:['inputFold/TB/tblite.yaml']},
 xtb:{label:'xTB（紧束缚）',token:'xtb',stage:'XTB',files:['inputFold/XTB/xtb.yaml']},
};
export function calculatorRows(doc,role){
 const explicit=fieldValue(doc,[role,'calculator']),prefix=fieldValue(doc,[role,'jobPrefix'])??fieldValue(doc,[role,'job_prefix']);
 const infer=prefix=>typeof prefix==='string'?prefix.toLowerCase().replace(/[0-9]/g,''):'';
 const calc=explicit??(Array.isArray(prefix)?prefix.map(infer):infer(prefix));
 const multi=Array.isArray(calc)||Array.isArray(prefix);
 const plugins=Array.isArray(calc)?calc:Array.isArray(prefix)?prefix.map(()=>calc):[calc];
 const stages=Array.isArray(prefix)?prefix:[prefix];
 const rows=plugins.map((token,i)=>({token:String(token??''),stage:String(stages[i]??'')}));
 return {rows,multi,connector:String(fieldValue(doc,[role,'connect'])??'naive'),valid:plugins.length===stages.length&&rows.every(r=>Object.hasOwn(methods,r.token)&&/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}$/.test(r.stage))&&new Set(rows.map(r=>r.stage)).size===rows.length};
}
const indexed=['mode','eps','maxStep','optimizer','maxMove','relaxLattice','exeCmd','queueName','numCore','preProcessing','waitTime','scaled_by_force','force_tolerance','stress_tolerance','ignore_weights'];
export function stageChanges(doc,role,rows,order,{single=false}={}){
 const changes=[[[role,'calculator'],single?rows[0].token:rows.map(r=>r.token)],[[role,'jobPrefix'],single?rows[0].stage:rows.map(r=>r.stage)]];
 if(fieldValue(doc,[role,'mode'])===undefined)changes.push([[role,'mode'],'serial']);
 for(const key of indexed){
  const value=fieldValue(doc,[role,key]);if(!Array.isArray(value))continue;
  if(value.length!==calculatorRows(doc,role).rows.length)return null;
  // A new stage inherits the previous stage's explicit setting. The user
  // can then adjust it in the stage card or YAML.
  changes.push([[role,key],single?value[order[0]]:order.map(i=>value[Math.min(i,value.length-1)])]);
 }
 return changes;
}
export function removeRole(text,role){
 const checked=inspectYaml(text);if(!checked.doc)return checked;if(checked.legacyTuple)return {error:'complex'};
 const root=checked.doc.contents;
 const pair=root?.items?.find(p=>p.key?.value===role);
 if(!pair)return {text};
 if(root.flow||pair.value?.anchor||pair.value?.tag||!pair.key.range)return {error:'complex'};
 const start=lineStart(text,pair.key.range[0]);
 const last=pair.value?.range?.[2]??pair.key.range[2];
 const end=text[last-1]==='\n'?last:lineEnd(text,last);
 const result=text.slice(0,start)+text.slice(end);
 return inspectYaml(result).doc?{text:result}:{error:'complex'};
}
export function applyMethod(text,id,role='MainCalculator'){
 const method=Object.hasOwn(methods,id)?methods[id]:null;
 if(!method)return {text};
 const doc=inspectYaml(text).doc;
 const current=fieldValue(doc,[role,'calculator']);
 if(current===method.token)return {text};
 const existingStage=fieldValue(doc,[role,'jobPrefix']);
 const knownStage=typeof current==='string'&&Object.hasOwn(methods,current)?methods[current].stage:undefined;
 return patchYaml(text,[[[role,'calculator'],method.token],
  ...(!existingStage||existingStage===knownStage?[[[role,'jobPrefix'],role==='MLCalculator'?'ML':method.stage]]:[]),
  ...(fieldValue(doc,[role,'mode'])===undefined?[[[role,'mode'],'serial']]:[]),
  ...(['xtb','tblite'].includes(id)&&fieldValue(doc,[role,'relaxLattice'])===undefined?[[[role,'relaxLattice'],false]]:[])]);
}

// These managed recipes never relay arbitrary nested scheduler scripts.
export function usesCalculatorQueue(doc){
 const present=value=>Array.isArray(value)?value.some(present):value!=null&&value!=='';
 const parallel=value=>value==='parallel'||Array.isArray(value)&&value.includes('parallel');
 return [[],['MainCalculator'],['MLCalculator']].some(role=>parallel(fieldValue(doc,[...role,'mode']))||['preProcessing','pre_processing'].some(key=>present(fieldValue(doc,[...role,key]))));
}
export function recipePlan(id,input){
 const doc=inspectYaml(input.text).doc;
 const hasMl=doc?.has('MLCalculator')===true;
 const main=calculatorRows(doc,'MainCalculator'),ml=calculatorRows(doc,'MLCalculator');
 const chain=/^magus-(?:calculate|search)-stages(?:-pool)?$/.test(id);
 const native=/^magus-native-(calculate|search)-(cpu|cuda)$/.exec(id);
 if(native){
  if(usesCalculatorQueue(doc)||fieldValue(doc,['generator','mode'])==='parallel')return {issue:'queue'};
   const target=hasMl?ml:main;
  if(!main.valid||!target.valid||[main,target].some(c=>c.multi&&!connectors.includes(c.connector))||hasMl&&new Set([...main.rows,...ml.rows].map(row=>row.stage)).size!==main.rows.length+ml.rows.length)return {issue:'calculator'};
  if(!hasMl&&main.rows.some(s=>activeMethods.includes(s.token)))return {issue:'ml'};
  return {parameters:{options:JSON.stringify({native_plugin:target.multi?target.connector:target.rows[0].token,native_ml:hasMl,model_device:native[2],mode:native[1]==='calculate'?input.mode||'relax':'relax'})}};
 }
 if(chain){
   if(usesCalculatorQueue(doc)||fieldValue(doc,['generator','mode'])==='parallel')return {issue:'queue'};
  if(hasMl||!main.multi||!main.valid||main.connector!=='naive'||main.rows.length<2||main.rows.length>stageContract.max_stages)return {issue:'stages'};
  const profileFor=({token,stage})=>{
   if(token==='quip')return input.paths[`inputFold/${stage}/gap.xml`]?'quip-gap':'quip-sw';
   return Object.hasOwn(stageProfiles,token)?token:undefined;
  };
  const profiles=main.rows.map(profileFor);
  if(profiles.some(p=>!p||!id.includes('calculate')&&stageContract.molecular_only.includes(p))||main.rows.some(r=>!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(r.stage)))return {issue:'stages'};
  return {parameters:{stage_chain:main.rows.map((s,i)=>s.stage+':'+profiles[i]).join(','),...(id.includes('calculate')?{mode:input.mode||'relax'}:{})}};
 }
 if(main.multi&&!id.startsWith('magus-generate'))return {issue:'stages'};
 if(hasMl){
  const mlToken=ml.rows[0].token,mainToken=main.rows[0].token;
  const fixed=/^magus-search-(?:queue-)?ml-nep$/.test(id)&&mainToken==='nep-noselect'&&mlToken==='nep-noselect';
  const train=/^magus-search-(?:queue-)?train-nep$/.test(id)&&mainToken==='nep-noselect'&&mlToken==='nep'||/^magus-search-qe-(?:relax-)?train-nep$/.test(id)&&['qe','espresso'].includes(mainToken)&&mlToken==='nep';
  if(!ml.valid||ml.multi||!fixed&&!train)return {issue:'ml'};
 }else if(/^magus-search-(?:queue-|qe-(?:relax-)?)?(?:ml-|train-)nep$/.test(id))return {issue:'ml'};
 return {};
}

export function recipeMismatch(id,input){
 const issue=recipePlan(id,input).issue;if(issue)return issue;
 const flags=input.exampleFlags??[];
 if(flags.some(flag=>flag==='-p'?!/^magus-search-pa(?:-nep)?$/.test(id):flag==='-smfr'?!/^magus-search-smfr(?:-nep)?$/.test(id):flag==='--host-guest-seed'?!id.includes('host-guest'):flag==='-j'?!/generate-(?:workers|layer-pool|molecular-pool)/.test(id):flag==='-m'&&!/^magus-(?:native-search|search-(?:queue-)?(?:ml|train)-nep|search-qe-(?:relax-)?train-nep)/.test(id)))return 'example-options';
 const exact={
  'magus-calculate':'emt','magus-search':'emt','magus-search-binary-emt':'emt',
  'magus-calculate-nep':'nep-noselect','magus-search-nep':'nep-noselect',
  'magus-calculate-qe':['qe','espresso'],'magus-calculate-qe-relax':['qe','espresso'],'magus-search-qe':['qe','espresso'],
  'magus-calculate-vasp':'vasp','magus-search-vasp':'vasp','magus-calculate-tblite':'tblite','magus-search-tblite':'tblite','magus-calculate-xtb':'xtb',
  'magus-calculate-ani':'ani','magus-calculate-dftb':'dftb','magus-calculate-kim':['kim','KIM'],'magus-search-kim':['kim','KIM'],
  ...Object.fromEntries(external.serial_calculate.flatMap(k=>[[`magus-calculate-external-${k}`,k],[`magus-calculate-external-${k}-cuda`,k]])),
 };
 const expected=Object.hasOwn(exact,id)?exact[id]:id.startsWith('magus-calculate-mattersim-')?'mattersim-noselect':id.startsWith('magus-calculate-chgnet-')?'chgnet':id.startsWith('magus-calculate-lammps-')?'lammps':id.startsWith('magus-calculate-quip-')?'quip':undefined;
 if(expected&&typeof input.calculator==='string'&&![].concat(expected).includes(input.calculator))return 'calculator';
 const fixed={'magus-calculate-qe':'scf','magus-calculate-qe-relax':'relax','magus-calculate-mattersim-scf':'scf','magus-calculate-mattersim-relax':'relax','magus-calculate-chgnet-cpu':'scf','magus-calculate-chgnet-cuda':'scf','magus-calculate-chgnet-cpu-relax':'relax','magus-calculate-chgnet-cuda-relax':'relax'};
 if(input.mode&&Object.hasOwn(fixed,id)&&fixed[id]!==input.mode)return 'mode';
 const doc=inspectYaml(input.text).doc;
 if(/^magus-(?:calculate|search)(?:-|$)/.test(id)&&usesCalculatorQueue(doc))return 'queue';
  if(['magus-search','magus-search-nep','magus-search-qe','magus-search-vasp','magus-search-tblite'].includes(id)&&doc?.has('Fitness'))return 'fitness';
 if(id.startsWith('magus-generate')){
  const shape=fieldValue(doc,'structureType')??'bulk',mol=fieldValue(doc,'molMode')===true;
   if(input.exampleFlags?.includes('--host-guest-seed'))return;
  if(shape==='layer'&&(mol||id!=='magus-generate-layer-pool')||shape==='bulk'&&(id==='magus-generate-layer-pool'||mol!==(id==='magus-generate-molecular-pool'))||!['bulk','layer'].includes(shape)||fieldValue(doc,'use_proto')===true)return 'geometry';
 }
}
export function editedText(draft){return draft.editing??draft.text;}
export function forJob(draft,operation){
 const text=draft.text;
 if(!text?.trim())return undefined;
 const {doc}=inspectYaml(text);
 const templateDrafts=[...new Set(['MainCalculator','MLCalculator'].flatMap(role=>calculatorRows(doc,role).rows.flatMap(row=>stageInputFiles(row.token,row.stage,operation==='search',draft.mode))))].filter(name=>Object.hasOwn(draft.templates??{},name));
 return {text,paths:{...draft.paths},templateDrafts,mode:operation==='calculate'?draft.mode:undefined,
  number:operation==='generate'?draft.number:undefined,calculator:calculatorRows(doc,'MainCalculator').rows[0]?.token||undefined,pool:draft.pool,exampleFlags:draft.example?.flags};
}
