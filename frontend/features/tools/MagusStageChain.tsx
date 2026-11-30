import {t} from '../../ui/i18n';

import {SeedEditor,seedPorts} from './MagusSearchSeeds';
import {OperatorConfig} from './MagusSearchOperators';
import {SimilarityConfig} from './MagusSearchSimilarity';
import {FitnessConfig} from './MagusSearchFitness';
import contract from '../../../contracts/tools/magus-stage-chain.json';
const profiles:Record<string,{calculator:string;inputs:Record<string,string[]>}>=contract.profiles;
export const defaultChain=contract.default;
export function stageRecipe(recipe:string){return recipe==='magus-calculate-stages'||recipe==='magus-search-stages'||recipe==='magus-search-stages-pool';}
function rows(chain:string){return chain.split(',').map(s=>{const [stage='',calculator='']=s.split(':');return {stage,calculator};});}
export function stagePorts(chain:string,calculate:boolean,pool=false,seeds:string[]=[]):Record<string,{filename:string}>{
 const ports:Record<string,{filename:string}>={config:{filename:'config.yaml'}};
 if(calculate)ports.structures={filename:'structures.traj'};else if(pool)ports['formula-pool']={filename:'formula-pool.txt'};
 if(!calculate)Object.assign(ports,seedPorts(seeds));
  rows(chain).forEach(({stage,calculator:profile},i)=>{const spec=profiles[profile];if(!spec)return;const primary='settings' in spec.inputs?'settings':'model';for(const [role,[leaf]] of Object.entries(spec.inputs))ports[`stage-${i+1}${role===primary?'':'-'+role}`]={filename:`inputFold/${stage}/${leaf}`};});return ports;
}
export function stageFiles(chain:string,calculate:boolean,old:Record<string,string>,pool=false,seeds=Object.keys(old).filter(k=>k.startsWith('Seeds/'))){return Object.fromEntries(Object.values(stagePorts(chain,calculate,pool,seeds)).map(({filename})=>[filename,old[filename]||'']));}
export function StageEditor({chain,calculate,mode,onChange,pool=false,togglePool,seeds=[],setSeeds,manifest=false}:{chain:string;calculate:boolean;mode:string;onChange:(next:string,mode:string)=>void;pool?:boolean;togglePool?:(enabled:boolean)=>void;seeds?:string[];setSeeds?:(s:string[])=>void;manifest?:boolean}){
 const list=rows(chain);function apply(next:typeof list){onChange(next.map(r=>r.stage+':'+r.calculator).join(','),mode);}
 return <fieldset><legend>{t('原生多阶段计算')} · naive</legend>
 {!calculate&&<><FitnessConfig pool={pool}/><OperatorConfig/><SimilarityConfig/></>}
  {!calculate&&setSeeds&&<SeedEditor names={seeds} change={setSeeds} manifest={manifest}/> }
  {!calculate&&togglePool&&<label><input type="checkbox" checked={pool} onChange={e=>togglePool(e.target.checked)}/>{t('使用组成池')}</label>}
  {!calculate&&pool&&<p>formula-pool.txt · {t('每列给出对应公式单元的数量；固定组成使用一列，变组成每种单元各用一列。')}</p>}
  {calculate&&<label>{t('计算模式')}<select value={mode} onChange={e=>onChange(chain,e.target.value)}><option value="relax">{t('结构弛豫')}</option><option value="scf">SCF</option></select></label>}
 <p>{t(mode==='scf'?'单点只调用最后一个阶段。':'各阶段按从上到下的顺序弛豫，上一阶段的结构传给下一阶段。')}</p>
 {list.map((r,i)=><div className="form-row" key={i}><label>{t('阶段名')} {i+1}<input required maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_\u002D]*" value={r.stage} onChange={e=>{const s=e.target.value;if(/^[A-Za-z0-9_-]*$/.test(s))apply(list.map((v,j)=>i===j?{...v,stage:s}:v));}}/></label>
 <label>{t('计算器')}<select value={r.calculator} onChange={e=>apply(list.map((v,j)=>i===j?{...v,calculator:e.target.value}:v))}>{Object.keys(profiles).filter(k=>calculate||!contract.molecular_only.includes(k)).map(s=><option key={s}>{s}</option>)}</select></label>
 <button type="button" disabled={!i} onClick={()=>{const a=[...list];[a[i-1],a[i]]=[a[i],a[i-1]];apply(a);}}>{t('上移')}</button><button type="button" disabled={list.length<=2} onClick={()=>apply(list.filter((_,j)=>j!==i))}>{t('移除')}</button></div>)}
 <button type="button" disabled={list.length>=contract.max_stages} onClick={()=>{let i=list.length+1;while(list.some(s=>s.stage==='S'+i))i++;apply([...list,{stage:'S'+i,calculator:'lj'}]);}}>{t('添加阶段')}</button>
 {list.some(r=>profiles[r.calculator]?.calculator==='quip')&&<p>{t('SW 和 GAP 都使用原生 quip 计算器。请为每个阶段绑定配置和势文件。')}<br/><code>calculator: [{list.map(r=>profiles[r.calculator]?.calculator??r.calculator).join(', ')}]</code></p>}
  <small>{t('阶段名和计算器顺序须与配置中的 jobPrefix、calculator 列表一致。')}</small></fieldset>;
}
