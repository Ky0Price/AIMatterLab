import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';

type Params=Record<string,string|number|boolean>;
export function GenerateOptions({params,change,disabled=false,queued=false,cpus=2,seed=false}:{params:Params;change:(p:Params)=>void;disabled?:boolean;queued?:boolean;cpus?:number;seed?:boolean}){
 const workers=Number(params.workers??1);
 function number(key:string,text:string){const next={...params};if(!text){delete next[key];if(queued&&key==='chunk_size')next.chunk_size=0;}else{const n=Number(text);if(!Number.isSafeInteger(n)||n<1)return;next[key]=n;}if(key==='workers'&&(!text||Number(text)===1)){if(queued)next.chunk_size=0;else delete next.chunk_size;}change(next);}
 return <fieldset data-testid="magus-generate-options" disabled={disabled}><legend>{magusText('copy.d6bf8eb4f8db')}</legend>
  <label>{magusText('copy.7a900e3f0ff1')}<input type="number" min={1} max={1000} required={queued} placeholder={seed?magusText('copy.6e0ca6d3e1dc'):'10'} value={params.number===undefined?'':String(params.number)} onChange={e=>number('number',e.currentTarget.value)}/></label>
  <label>{t(seed?magusText('copy.fa73776e0a17'):magusText('copy.40afded7e865'))}<input type="number" min={1} max={cpus} required value={workers} onChange={e=>number('workers',e.currentTarget.value)}/></label>
  {!seed&&workers>1&&<label>{magusText('copy.c901fb8d0a99')}<input type="number" min={1} max={1000} placeholder={magusText('copy.7eb336e42cb5')} value={Number(params.chunk_size)||''} onChange={e=>number('chunk_size',e.currentTarget.value)}/></label>}
  {!queued&&!seed&&<Disclosure data-testid="layer-config-example" summary={<> {magusText('copy.d9ecac2bea4c')}</>}><p>{magusText('copy.2a6d35094b58')}</p><pre>{`structureType: layer\ndimension: 2\nspg_type: layer\nspacegroup: [2]\nsymbols: [B, N]\nformula: [1, 1]\nmin_n_atoms: 6\nmax_n_atoms: 6\nmin_thickness: 2\nmax_thickness: 5\nthickness_tolerance: 2\nvacuum_thickness: 22\nvolRatio: 3\ndRatio: 0.65`}</pre><small>{magusText('copy.3691b282e6c1')}</small></Disclosure>}
  {queued&&<small>{magusText('copy.51b75ac7c9ac')}</small>}
 </fieldset>;
}
export function GenerateInputs({inputs,change,disabled}:{inputs:Record<string,string>;change:(v:Record<string,string>)=>void;disabled:boolean}){
 function toggle(name:string,checked:boolean){const next={...inputs};if(checked)next[name]='';else delete next[name];change(next);}
 const blocks=Object.keys(inputs).filter(n=>n.startsWith('blocks/'));
 function addBlock(){for(let i=1;i<=16;i++){const n=`blocks/block-${i}.xyz`;if(!Object.hasOwn(inputs,n)){toggle(n,true);return;}}}
 return <fieldset disabled={disabled}><legend>{magusText('copy.e72e9359f2b8')}</legend>{[['formula-pool.txt',magusText('copy.fd64e086d187')],['seed.vasp',magusText('copy.5e1e10b4492d')]].map(([name,label])=><label key={name}><input type="checkbox" disabled={name==='seed.vasp'&&blocks.length>0} checked={Object.hasOwn(inputs,name)} onChange={e=>toggle(name,e.currentTarget.checked)}/>{t(label)}</label>)}
  <button type="button" className="button" disabled={blocks.length>=16||Object.hasOwn(inputs,'seed.vasp')} onClick={addBlock}>{magusText('copy.ce6a3efc7c65')}</button>
  {blocks.length>0&&<section data-testid="molecular-block-options"><p>{magusText('copy.92392685d2d8')}</p><pre>{`molMode: true\ninputMols: [${blocks.join(', ')}]\nformula: [${blocks.map(()=>1).join(', ')}]`}</pre>{blocks.length>1&&<Disclosure data-testid="molecular-var-example" summary={<> {magusText('copy.863db6fa3010')}</>}><p>{magusText('copy.256b8579c47d')}</p><pre>{`formulaType: var\nformula: [${blocks.map((_,i)=>`[${blocks.map((__,j)=>i===j?1:0).join(', ')}]`).join(', ')}]\nfull_ele: false`}</pre></Disclosure>}<button type="button" className="button" onClick={()=>toggle(blocks[blocks.length-1],false)}>{magusText('copy.8849c2ac0b71')}</button></section>}</fieldset>;
}
