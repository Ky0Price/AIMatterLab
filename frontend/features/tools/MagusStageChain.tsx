import {magusText} from '../../ui/magus-text';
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
 return <fieldset><legend>{magusText('stages.title')} · naive</legend>
 {!calculate&&<><FitnessConfig pool={pool}/><OperatorConfig/><SimilarityConfig/></>}
  {!calculate&&setSeeds&&<SeedEditor names={seeds} change={setSeeds} manifest={manifest}/> }
  {!calculate&&togglePool&&<label><input type="checkbox" checked={pool} onChange={e=>togglePool(e.target.checked)}/>{magusText('copy.fd64e086d187')}</label>}
  {!calculate&&pool&&<p>formula-pool.txt · {magusText('copy.8f6676b840fd')}</p>}
  {calculate&&<label>{magusText('copy.322f17fa82d4')}<select value={mode} onChange={e=>onChange(chain,e.target.value)}><option value="relax">{magusText('copy.798c37b49099')}</option><option value="scf">SCF</option></select></label>}
 <p>{t(mode==='scf'?magusText('copy.045517fb8dd9'):magusText('copy.ec69f54a6d38'))}</p>
 {list.map((r,i)=><div className="form-row" key={i}><label>{magusText('copy.4084590d8717')} {i+1}<input required maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_\u002D]*" value={r.stage} onChange={e=>{const s=e.target.value;if(/^[A-Za-z0-9_-]*$/.test(s))apply(list.map((v,j)=>i===j?{...v,stage:s}:v));}}/></label>
 <label>{magusText('copy.1283ddbf6956')}<select value={r.calculator} onChange={e=>apply(list.map((v,j)=>i===j?{...v,calculator:e.target.value}:v))}>{Object.keys(profiles).filter(k=>calculate||!contract.molecular_only.includes(k)).map(s=><option key={s}>{s}</option>)}</select></label>
 <button type="button" disabled={!i} onClick={()=>{const a=[...list];[a[i-1],a[i]]=[a[i],a[i-1]];apply(a);}}>{magusText('copy.f853a70b1204')}</button><button type="button" disabled={list.length<=2} onClick={()=>apply(list.filter((_,j)=>j!==i))}>{magusText('copy.6135d4159e89')}</button></div>)}
 <button type="button" disabled={list.length>=contract.max_stages} onClick={()=>{let i=list.length+1;while(list.some(s=>s.stage==='S'+i))i++;apply([...list,{stage:'S'+i,calculator:'lj'}]);}}>{magusText('copy.403ddf6d85ea')}</button>
 {list.some(r=>profiles[r.calculator]?.calculator==='quip')&&<p>{magusText('copy.79167740eccd')}<br/><code>calculator: [{list.map(r=>profiles[r.calculator]?.calculator??r.calculator).join(', ')}]</code></p>}
  <small>{magusText('stages.order')}</small></fieldset>;
}
