import {type ReactNode} from 'react';
import type {Document} from 'yaml';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import Field from '../../ui/Field';
import Notice from '../../ui/Notice';
import {getLanguage} from '../../ui/i18n';
import MagusCalculatorForm from './MagusCalculatorForm';
import MagusQueueFields from './MagusQueueFields';
import {composition,fieldValue,groupText,parseGroups,type AuthorDraft,type AuthorOperation} from './magus-authoring.mjs';

export const l=(zh:string,en:string)=>getLanguage()==='en'?en:zh;
const title=(label:string,original:string)=>`${label} (${original})`;
export type Change=[string|string[],unknown][];
function text(value:unknown){return typeof value==='string'||typeof value==='number'?String(value):'';}
function Numeric({label,original,value,change,min=1,decimal=false,hint}:{label:string;original:string;value:unknown;change:(v:number|undefined)=>void;min?:number;decimal?:boolean;hint?:string}){
 return <Field label={title(label,original)} description={hint}>{p=><input {...p} type="number" min={min} step={decimal?'any':1} value={text(value)} onChange={e=>change(e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/>}</Field>;
}
function Compositions({doc,patch,disabled,fixed=false}:{doc:Document;patch:(c:Change)=>void;disabled:boolean;fixed?:boolean}){
 const {mode,names,matrix,plain}=composition(doc);
 const variable=!fixed&&mode==='var';
 function update(nextNames:string[],nextMatrix:number[][]){patch([['symbols',nextNames],['formula',variable?nextMatrix:nextMatrix[0]]]);}
 return <fieldset className="magus-author-plain" disabled={disabled||!plain||!(fixed?['fix']:['fix','var']).includes(String(mode))}><legend>{l('元素与配比','Elements and composition')} (symbols, formula)</legend>
  {!plain&&<Notice compact>{l('此组成使用了表单无法表示的 YAML，请在编辑器里修改。','Edit this composition in YAML; the form cannot represent it.')}</Notice>}
  {!fixed&&<Field label={title(l('组成类型','Composition type'),'formulaType')}>{p=><select {...p} value={String(mode)} onChange={e=>{const next=e.currentTarget.value;if(next===mode)return;patch([['formulaType',next],...(names.length?[['formula',next==='var'?matrix:matrix[0]] as [string,unknown]]:[])]);}}>
   <option value="fix">{l('固定组成（fix）','Fixed composition (fix)')}</option><option value="var">{l('可变组成（var）','Variable composition (var)')}</option>
  </select>}</Field>}
  {variable&&<p className="muted">{l('每行定义一个化学式单元。0 表示该单元不含此元素。','Each row defines a formula unit. A zero omits that element from the unit.')}</p>}
  {names.map((name,i)=><div className="magus-author-row" key={i}>
   <Field label={`${l('元素','Element')} ${i+1} (symbols)`}>{p=><input {...p} maxLength={2} value={name} placeholder="Al" onChange={e=>update(names.map((n,j)=>i===j?e.currentTarget.value.trim():n),matrix)}/>}</Field>
   {!variable&&<Numeric label={`${l('化学计量数','Stoichiometric count')} ${i+1}`} original="formula" value={matrix[0]?.[i]} change={v=>update(names,[names.map((_,j)=>i===j?v??0:matrix[0]?.[j]??0)])}/>}
   <Button aria-label={`${l('删除元素','Remove element')} ${i+1}`} onClick={()=>update(names.filter((_,j)=>i!==j),matrix.map(row=>row.filter((_,j)=>i!==j)))}>{l('删除','Remove')}</Button>
  </div>)}
  <Button data-testid="magus-add-element" onClick={()=>update([...names,''],matrix.map(row=>[...row,variable?0:1]))}>{l('添加元素','Add element')}</Button>
  {variable&&names.length>0&&<div className="magus-units">{matrix.map((row,i)=><div key={i} className="magus-author-row"><strong>{l('化学式单元','Formula unit')} {i+1}</strong>{names.map((n,j)=><Numeric key={j} label={`${n||l('元素','Element')} · ${l('单元','Unit')} ${i+1}`} original="formula" min={0} value={row[j]} change={v=>update(names,matrix.map((r,k)=>k===i?names.map((_,c)=>c===j?v??0:r[c]??0):r))}/>)}<Button disabled={matrix.length<=1} onClick={()=>update(names,matrix.filter((_,j)=>j!==i))}>{l('删除单元','Remove unit')}</Button></div>)}<Button data-testid="magus-add-formula-unit" onClick={()=>update(names,[...matrix,names.map((_,i)=>i===0?1:0)])}>{l('添加化学式单元','Add formula unit')}</Button></div>}
 </fieldset>;
}
export default function MagusAuthoringForm({operation,doc,draft,patch,replace,change,pathField,confirmChange}:{operation:AuthorOperation;doc:Document;draft:AuthorDraft;patch:(c:Change)=>void;replace:(text:string)=>void;change:(v:Partial<AuthorDraft>)=>void;pathField:(name:string,label:string)=>ReactNode;confirmChange:(apply:()=>void,action:'formula'|'method'|'remove-ml')=>void}){
 const calc=operation==='calculate',search=operation==='search',generate=operation==='generate';
 const geometry=fieldValue(doc,'structureType')??'bulk';
 const atom=(key:string,label:string)=><Numeric label={label} original={key} value={fieldValue(doc,key)} change={v=>patch([[key,v]])}/>;
 const gparam=(key:string,label:string,hint?:string,decimal=true)=><Numeric label={label} original={key} value={fieldValue(doc,key)} min={decimal?0:1} decimal={decimal} hint={hint} change={v=>patch([[key,v]])}/>;
 const group=fieldValue(doc,'spacegroup');
 const kinds:Record<string,[string,string]>={bulk:['三维晶体','3D crystal'],layer:['二维层','2D layer'],chain:['一维链','1D chain'],confined_1d:['受限一维','Confined 1D'],confined_2d:['受限二维','Confined 2D'],cluster:['团簇','Cluster'],surface:['表面重构','Surface reconstruction'],adclus:['表面吸附团簇','Adsorbed cluster'],interface:['界面','Interface']};
 const molecular=fieldValue(doc,'molMode')===true;
 const standard=geometry==='bulk'||geometry==='layer';
 const molecules=fieldValue(doc,'inputMols')??fieldValue(doc,'input_mols');
 return <div className="magus-author-form" data-testid="magus-author-form">
  {!calc&&<>
   <Field label={title(l('结构类型','Structure type'),'structureType')}>{p=><select {...p} value={String(geometry)} onChange={e=>patch([['structureType',e.currentTarget.value]])}>
     {Object.entries(kinds).map(([kind,label])=><option key={kind} value={kind}>{l(...label)} ({kind})</option>)}
     {!Object.hasOwn(kinds,String(geometry))&&<option value={String(geometry)}>{String(geometry)} · YAML</option>}
    </select>}</Field>
    {!standard&&<Notice compact>{l('专项结构需要参考结构、几何约束或专用设置。建议先载入对应示例；切换类型不会自动生成这些参数，也不代表当前作业方法支持运行。','Specialized structures require references, geometric constraints or other settings. Start with a matching example; choosing a type does not create these inputs or certify a job route.')}</Notice>}
    <label className="magus-author-check"><input type="checkbox" checked={molecular} onChange={e=>patch([['molMode',e.currentTarget.checked]])}/>{title(l('使用分子构件','Use molecular building blocks'),'molMode')}</label>
    {molecular?<>
     <Field label={title(l('分子构件文件','Molecular building-block files'),'inputMols')} description={l('按化学式中的顺序填写相对路径，每行一个 XYZ 文件。','Enter one relative XYZ path per line, in formula order.')}>{p=><textarea {...p} rows={3} key={JSON.stringify(molecules)} defaultValue={Array.isArray(molecules)?molecules.join('\n'):''} onBlur={e=>{const paths=e.currentTarget.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);if(JSON.stringify(paths)!==JSON.stringify(molecules??[]))patch([[doc.has('input_mols')?'input_mols':'inputMols',paths]]);}}/>}</Field>
     <Notice compact>{l('在 YAML 编辑器配置分子计量：formula 按分子文件顺序，不按元素顺序。','Edit molecular stoichiometry in YAML: formula follows building-block files, not elements.')}</Notice>
    </>:standard&&<Compositions doc={doc} disabled={false} patch={changes=>{if(changes.some(([k,v])=>k==='formulaType'&&v==='fix')&&composition(doc).matrix.length>1)confirmChange(()=>patch(changes),'formula');else patch(changes);}}/>}
    {atom('min_n_atoms',l('每个晶胞最小原子数','Minimum atoms per cell'))}
   {atom('max_n_atoms',l('每个晶胞最大原子数','Maximum atoms per cell'))}
   {generate&&<Numeric label={l('目标结构数量','Target structure count')} original="--number" value={draft.number} change={v=>change({number:v??''})} hint={l('实际生成数可能少于目标数量。','Fewer structures may be generated if constraints cannot be met.')}/>}
   {search&&<><div className="magus-author-grid">
    {atom('initSize',l('初始种群规模','Initial population size'))}
    {atom('popSize',l('每代种群规模','Population size per generation'))}
    {atom('numGen',l('搜索代数','Number of generations'))}
   </div>
    <Field label={title(l('筛选目标','Selection objective'),'Fitness')} description={l('常规方法可沿用默认目标：固定组成按焓，可变组成按距凸包能量。显式指定目标需要支持 Fitness 的搜索方法；多目标可在 YAML 中配置。','Standard recipes can use the default objective: enthalpy for fixed composition and energy above hull for variable composition. Explicit objectives require a search recipe that supports Fitness; edit multiple objectives in YAML.')}>{p=>{const f=fieldValue(doc,'Fitness');const value=Array.isArray(f)&&f.length===1?String(f[0]):f===undefined?'':'custom';return <select {...p} value={['','Ehull','Enthalpy'].includes(value)?value:'custom'} onChange={e=>patch([['Fitness',e.currentTarget.value?[e.currentTarget.value]:undefined]])}><option value="">{l('沿用 MAGUS 默认','MAGUS default')}</option><option value="Enthalpy">{l('焓（Enthalpy）','Enthalpy')}</option><option value="Ehull">{l('距凸包能量（Ehull）','Energy above hull (Ehull)')}</option><option value="custom" disabled>{l('在 YAML 中定义','Defined in YAML')}</option></select>;}}</Field>
   </>}
   <label className="magus-author-check"><input type="checkbox" checked={draft.pool} onChange={e=>change({pool:e.currentTarget.checked})}/>{title(l('指定组成池','Specify a composition pool'),'--formula-pool')}</label>
   {draft.pool&&pathField('formula-pool.txt',l('组成池文件：每列对应一个化学式单元','Composition pool file: one column per formula unit'))}
  </>}
  {calc&&<>{pathField('structures.traj',l('待计算的结构文件（structures）','Input structures (structures)'))}<Field label={title(l('计算任务','Calculation task'),'--mode')}>{p=><select {...p} value={draft.mode} onChange={e=>change({mode:e.currentTarget.value})}>
   <option value="">{l('选择计算任务','Choose a task')}</option><option value="scf">{l('单点计算（scf）','Single point (scf)')}</option><option value="relax">{l('结构弛豫（relax）','Geometry relaxation (relax)')}</option>
  </select>}</Field></>}
  {!generate&&<MagusCalculatorForm doc={doc} text={draft.text} mode={draft.mode} search={search} patch={patch} replace={replace} pathField={pathField} confirmChange={confirmChange}/>}
   {search&&<MagusQueueFields doc={doc} scope="generator" patch={patch}/>}
    <Disclosure summary={l('高级参数','Advanced settings')} data-testid="magus-author-advanced" variant="section">
   {!calc&&standard&&<>
     <Field label={title(l('允许的对称群','Allowed symmetry groups'),'spacegroup')} description={geometry==='layer'?l('层群 1–80／平面群 1–17。支持编号和逗号分隔的区间。','Layer 1–80 / plane 1–17. Use numbers and comma-separated ranges.'):l('可填 1-230，也可混合使用编号和区间（如 1, 19, 75-80）；留空使用默认。','Use 1-230 or mix group numbers and ranges (e.g. 1, 19, 75-80); leave blank for the default.')}>{p=>{const formatted=groupText(group),max=geometry==='layer'?(fieldValue(doc,'spg_type')==='plane'?17:80):235;return <input {...p} key={formatted+':'+max} defaultValue={formatted} onInput={e=>e.currentTarget.setCustomValidity('')} onBlur={e=>{const target=e.currentTarget;target.setCustomValidity('');if(target.value.trim()===formatted)return;const parsed=parseGroups(target.value,max);if(parsed.error){target.setCustomValidity(parsed.error==='range'?l(`请使用 1–${max} 内的编号，区间从小到大。`,`Use group numbers from 1 to ${max} and ascending ranges.`):l('请输入编号或区间，例如 1, 19, 75-80。','Enter group numbers or ranges, e.g. 1, 19, 75-80.'));target.reportValidity();return;}patch([['spacegroup',parsed.value]]);}}/>;}}</Field>
     <div className="magus-author-grid">
     {gparam('volRatio',l('体积系数','Volume factor'),l('缩放生成初始结构时估算的体积。','Scales the estimated volume used to generate initial structures.'))}
     {gparam('dRatio',l('最小距离系数','Minimum distance factor'),l('缩放原子间最小允许距离。','Scales the minimum allowed interatomic distance.'))}
    </div>
    {geometry==='layer'&&<><Field label={title(l('对称群类型','Symmetry family'),'spg_type')}>{p=><select {...p} value={text(fieldValue(doc,'spg_type'))||'layer'} onChange={e=>patch([['spg_type',e.currentTarget.value]])}><option value="layer">{l('层群（layer）','Layer group (layer)')}</option><option value="plane">{l('平面群（plane）','Plane group (plane)')}</option></select>}</Field><div className="magus-author-grid">
     {gparam('min_thickness',l('最小层厚 / Å','Minimum layer thickness / Å'))}{gparam('max_thickness',l('最大层厚 / Å','Maximum layer thickness / Å'))}{gparam('vacuum_thickness',l('真空厚度 / Å','Vacuum thickness / Å'))}
    </div></>}
   </>}
   {search&&<div className="magus-author-grid">{atom('saveGood',l('每代保留的优良结构数','Good structures kept per generation'))}{gparam('randRatio',l('随机生成结构比例','Random structure fraction'))}</div>}
  </Disclosure>
 </div>;
}
