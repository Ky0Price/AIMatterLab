import {useState,type ReactNode} from 'react';
import type {Document} from 'yaml';
import Button from '../../ui/Button';
import Field from '../../ui/Field';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import MagusQueueFields from './MagusQueueFields';
import {applyMethod,stageInputFiles,calculatorRows,connectors,fieldValue,methods,methodsForRole,optimizers,removeRole,stageChanges,type CalculatorRole,type CalculatorRow} from './magus-authoring.mjs';
import {l,type Change} from './MagusAuthoringForm';

const common=['vasp','qe','emt','nep-noselect','mace-noselect','mattersim-noselect','chgnet','m3gnet','tblite','xtb','dftb','abacus','lammps','kim','quip'];
function Plugin({role,value,change,label,search}:{role:CalculatorRole;value:string;change:(token:string)=>void;label:string;search:boolean}){
 const available=methodsForRole(role,search);
 function choices(tokens:string[]){return tokens.map(token=><option key={token} value={token}>{methods[token].label===token.toUpperCase()?methods[token].label:`${methods[token].label} (${token})`}</option>);}
 return <Field label={label}>{p=><select {...p} value={value} onChange={e=>change(e.currentTarget.value)}><option value="" disabled>{l('选择计算方法','Choose a method')}</option>
  {role==='MainCalculator'&&<optgroup label={l('常用方法','Common methods')}>{choices(common.filter(t=>available.includes(t)))}</optgroup>}
  {role==='MainCalculator'&&<optgroup label={l('其他 MAGUS 接口','Other MAGUS interfaces')}>{choices(available.filter(t=>!common.includes(t)))}</optgroup>}
  {role==='MLCalculator'&&<optgroup label={l('主动学习／训练接口','Active learning / training')}>{choices(available)}</optgroup>}
  {value&&!available.includes(value)&&<option value={value} disabled>{value} · {l('原 YAML 配置','existing YAML')}</option>}
 </select>}</Field>;
}

type Props={doc:Document;text:string;search:boolean;mode:string;patch:(c:Change)=>void;replace:(text:string)=>void;pathField:(filename:string,label:string)=>ReactNode;confirmChange:(apply:()=>void,action:'method'|'remove-ml')=>void};
export default function MagusCalculatorForm(props:Props){
 const {doc,text,search,patch,replace,pathField,confirmChange}=props;
 const [addingMl,setAddingMl]=useState(false);
 const [removeError,setRemoveError]=useState(false);
 const ml=doc.has('MLCalculator');
 const mainPlan=calculatorRows(doc,'MainCalculator'),mlPlan=calculatorRows(doc,'MLCalculator');
 return <>
  <CalculatorRoleForm {...props} role="MainCalculator"/>
  <fieldset className="magus-author-plain" data-testid="magus-author-ml"><legend>{l('机器学习计算器','Machine-learning calculator')} (MLCalculator)</legend>
   <Button onClick={()=>{if(ml){const result=removeRole(text,'MLCalculator');if(result.text!==undefined)confirmChange(()=>{replace(result.text);setAddingMl(false);},'remove-ml');else setRemoveError(true);}else setAddingMl(!addingMl);}}>{ml?l('移除 MLCalculator','Remove MLCalculator'):addingMl?l('取消添加','Cancel adding'):l('添加 MLCalculator','Add MLCalculator')}</Button>
   {ml&&removeError&&<Notice compact>{l('此配置使用复杂 YAML，请在 YAML 编辑器中移除 MLCalculator。','Remove this complex MLCalculator block in the YAML editor.')}</Notice>}
   {(ml||addingMl)&&<><p className="muted">{search?l('主计算器提供参考计算；启用后，作业按机器学习搜索（search -m）准备。只用预训练势时，请在主计算器选对应的 no-select 接口，不必添加 MLCalculator。','The main calculator provides reference calculations. This prepares an ML search (search -m). For a pretrained potential alone, choose its no-select plugin under MainCalculator instead.'):l('启用后，原生 calculate 优先使用 MLCalculator 批量处理已有结构，不会启动搜索；只用预训练势时，请在主计算器选对应的 no-select 接口。','Native calculate prefers MLCalculator for existing structures and does not start a search. For a pretrained potential alone, choose its no-select plugin under MainCalculator instead.')}</p>
    <CalculatorRoleForm {...props} role="MLCalculator"/>
    {search&&ml&&<Disclosure summary={l('参考计算设置','Reference calculation settings')}>
     {(['DFTScf','DFTRelax','SelectDFTScf'] as const).map(k=><label className="magus-author-check" key={k}><input type="checkbox" checked={fieldValue(doc,k)===true} onChange={e=>patch([[k,e.currentTarget.checked]])}/>{{DFTScf:l('参考单点标注','Reference single-point labeling'),DFTRelax:l('参考结构弛豫','Reference relaxation'),SelectDFTScf:l('仅对选出的结构做参考单点','Use reference single points on selected structures')}[k]} ({k})</label>)}
    </Disclosure>}
   </>}
  </fieldset>
  <Disclosure summary={l('原生接口的模型与附属文件','Native models and supporting files')} data-testid="magus-native-author-files">
   <p className="muted">{l('专用作业方法可以在下方直接绑定它要求的文件。使用 MAGUS 原生作业方式时，在这里绑定模型清单和项目附属文件；可反序列化的模型权重及脚本必须来自计算资源登记的可信目录。','Dedicated recipes can bind their own required files below. For native MAGUS jobs, bind the model selection file and project data here. Serialized models and scripts must come from the trusted resource catalog.')}</p>
   {pathField('native-models.yaml',l('原生模型选择清单（没有模型可留空）','Native model selection file (optional if no models)'))}
   {mainPlan.multi&&mainPlan.connector==='share-trainset'||ml&&mlPlan.multi&&mlPlan.connector==='share-trainset'?<Notice compact>{l('share-trainset 用于共享训练集的 MTP 组合，不是普通逐级弛豫。','share-trainset is for MTP stages sharing training data, not ordinary sequential relaxation.')}</Notice>:null}
  </Disclosure>
 </>;
}
function CalculatorRoleForm({doc,text,role,search,mode,patch,replace,pathField,confirmChange}:Props&{role:CalculatorRole}){
 const model=calculatorRows(doc,role),{rows,multi}=model;
 const [message,setMessage]=useState('');
 const current=rows[0];
 const unsupportedMl=role==='MLCalculator'&&rows.some(row=>row.token&&!methodsForRole(role,search).includes(row.token));
 const controls=search||mode!=='scf';
 const known=(t:string)=>Object.hasOwn(methods,t);
 function fresh(token:string){const base=methods[token]?.stage||'Stage',occupied=[...calculatorRows(doc,'MainCalculator').rows,...calculatorRows(doc,'MLCalculator').rows].map(row=>row.stage);let stage=base,i=2;while(occupied.includes(stage))stage=base+i++;return {token,stage};}
 function changeRows(next:CalculatorRow[],order:number[]){const changes=stageChanges(doc,role,next,order,{single:next.length===1&&rows.length>1});if(!changes){setMessage(l('逐阶段参数数量与阶段数不符，请先在 YAML 中修正。','Fix the length of the per-stage setting lists in YAML first.'));return;}setMessage('');patch(changes);}
 const edit=(index:number,value:Partial<CalculatorRow>)=>changeRows(rows.map((r,i)=>i===index?{...r,...value}:r),rows.map((_,i)=>i));
 function value(key:string,index:number){const v=fieldValue(doc,[role,key]);return Array.isArray(v)?v[index]:v;}
 function setting(key:string,index:number,v:unknown){
  const prior=fieldValue(doc,[role,key]);
  if(!multi){patch([[[role,key],v]]);return;}
  const next=rows.map((_,i)=>i===index?v:Array.isArray(prior)?prior[i]:prior);
  const defaults:Record<string,unknown>={optimizer:'bfgs',maxStep:100,eps:0.05,relaxLattice:true,mode:'serial',queueName:'',numCore:1,preProcessing:'',waitTime:200};
  patch([[[role,key],next.map(x=>x??defaults[key])]]);
 }
 function files({token,stage}:CalculatorRow){
  return stageInputFiles(token,stage,search,mode).map(file=>pathField(file,file));
 }
 function execution(index:number){return <MagusQueueFields doc={doc} scope={role} patch={patch} index={multi?index:undefined} setStage={setting}/>;}
  function options(index:number){return controls&&<div className="magus-author-grid">
  <Field label={l('弛豫优化器（optimizer）','Relaxation optimizer (optimizer)')} description={l('适用于使用 MAGUS／ASE 优化器的接口；外部程序可用自己的设置。','Applies to MAGUS/ASE optimizers; external codes can use their own settings.')}>{p=>{const v=String(value('optimizer',index)??'');return <select {...p} value={v} onChange={e=>setting('optimizer',index,e.currentTarget.value||undefined)}><option value="">{l('沿用默认','Use default')}</option>{optimizers.map(o=><option key={o}>{o}</option>)}{v&&!optimizers.includes(v)&&<option value={v}>{v} · YAML</option>}</select>;}}</Field>
  <Field label={l('弛豫晶胞（relaxLattice）','Relax cell (relaxLattice)')}>{p=><select {...p} value={String(value('relaxLattice',index)??'')} onChange={e=>setting('relaxLattice',index,e.currentTarget.value===''?undefined:e.currentTarget.value==='true')}><option value="">{l('沿用默认','Use default')}</option><option value="false">{l('固定晶胞','Fixed cell')}</option><option value="true">{l('允许变胞','Variable cell')}</option></select>}</Field>
  <Field label={l('最大弛豫步数（maxStep）','Maximum relaxation steps (maxStep)')}>{p=><input {...p} type="number" min={0} value={String(value('maxStep',index)??'')} onChange={e=>setting('maxStep',index,e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/>}</Field>
 </div>;}
 if(doc.has(role)&&!current.token&&!multi&&fieldValue(doc,[role,'jobPrefix'])===undefined){const node=doc.get(role,true);if(node&&typeof node==='object'&&('source' in node||'tag' in node&&node.tag))return <Notice compact>{l('此计算器由复杂 YAML 定义，请在 YAML 编辑器修改。','Edit this calculator in YAML; the form cannot represent it.')}</Notice>;}
 return <>
  {unsupportedMl&&<Notice compact>{l('已原样保留导入的 MLCalculator 配置。它不属于推荐的训练接口；请核对示例用途，或在 YAML 中调整。','The imported MLCalculator is preserved. This is not a recommended training interface; check its purpose or edit it in YAML.')}</Notice>}
   {!multi&&<><Plugin role={role} search={search} value={current.token} label={role==='MainCalculator'?l('能量计算方法（MainCalculator）','Energy calculation method (MainCalculator)'):l('机器学习方法（MLCalculator）','ML method (MLCalculator)')} change={token=>{const result=applyMethod(text,token,role);if(result.text===undefined){setMessage(l('无法在保留现有 YAML 的情况下修改，请在编辑器中修改。','Edit in YAML to preserve the existing configuration.'));return;}const apply=()=>{setMessage('');replace(result.text);};if(current.token)confirmChange(apply,'method');else apply();}}/>
   {known(current.token)&&<>{execution(0)}{files(current)}{options(0)}</>}
   {(role==='MainCalculator'||current.token&&['mtp','mtp2','mtp-lammps'].includes(current.token))&&<Button data-testid={`magus-add-chain-${role}`} onClick={()=>{const first=current.token?{...current,stage:current.stage||methods[current.token]?.stage||'S1'}:fresh('emt');const second=fresh(role==='MLCalculator'?first.token:first.token==='lj'?'emt':'lj');if(role==='MLCalculator'){const changes=stageChanges(doc,role,[first,second],[0,1]);if(changes)patch([...changes,[[role,'connect'],'share-trainset']]);}else changeRows([first,second],[0,1]);}}>{l('设置多阶段优化','Set up multistage optimization')}</Button>}
  </>}
  {multi&&<fieldset className="magus-author-plain" data-testid={`magus-stage-author-${role}`}><legend>{l('多阶段优化','Multistage optimization')} ({role})</legend>
   <p className="muted">{model.connector==='share-trainset'?l('仅适用于支持共享训练集的两个 MTP 阶段。','Only for two compatible MTP stages sharing a training set.'):mode==='scf'&&!search?l('naive 连接器做单点计算时只使用最后一级。','The naive connector evaluates only the last stage in single-point mode.'):l('naive 按表中顺序逐级弛豫，上一阶段的结构传给下一阶段。','The naive connector relaxes in order, passing structures from one stage to the next.')}</p>
   <Field label={l('阶段连接方式（connect）','Stage connector (connect)')}>{p=><select {...p} value={model.connector} onChange={e=>patch([[[role,'connect'],e.currentTarget.value]])}>{connectors.filter(k=>role==='MainCalculator'||model.connector===k||k==='share-trainset').map(k=><option key={k}>{k}</option>)}{!connectors.includes(model.connector)&&<option>{model.connector}</option>}</select>}</Field>
   {!model.valid&&<Notice compact severity="warning">{l('请核对每个阶段的计算方法和不重复的阶段名。','Check the calculator and distinct jobPrefix for each stage.')}</Notice>}
   {rows.map((r,i)=><fieldset key={i} className="magus-author-plain"><legend>{l('阶段','Stage')} {i+1}</legend>
    <div className="magus-author-grid"><Field label={`${l('阶段名','Stage name')} ${i+1} (jobPrefix)`}>{p=><input {...p} key={r.stage} defaultValue={r.stage} maxLength={96} onBlur={e=>{const stage=e.currentTarget.value.trim();if(stage!==r.stage)edit(i,{stage});}}/>}</Field>
     <Plugin role={role} search={search} value={r.token} label={`${l('阶段计算方法','Stage method')} ${i+1}`} change={token=>edit(i,{token})}/></div>
    {execution(i)}{options(i)}{files(r)}
    <div className="button-row"><Button disabled={!i} onClick={()=>{const order=rows.map((_,j)=>j);[order[i-1],order[i]]=[i,i-1];changeRows(order.map(j=>rows[j]),order);}}>{l('上移','Move up')}</Button><Button disabled={rows.length<=1} onClick={()=>{const order=rows.map((_,j)=>j).filter(j=>j!==i);confirmChange(()=>changeRows(order.map(j=>rows[j]),order),'method');}}>{l('移除阶段','Remove stage')}</Button></div>
   </fieldset>)}
   <Button disabled={rows.length>=12} onClick={()=>changeRows([...rows,fresh(role==='MLCalculator'?(current.token||'mtp'):'lj')],[...rows.map((_,i)=>i),rows.length])}>{l('添加阶段','Add stage')}</Button>
  </fieldset>}
  {message&&<Notice compact severity="warning">{message}</Notice>}
 </>;
}
