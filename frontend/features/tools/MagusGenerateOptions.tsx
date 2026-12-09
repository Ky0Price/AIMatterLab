import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';

type Params=Record<string,string|number|boolean>;
export function GenerateOptions({params,change,disabled=false,queued=false,cpus=2,seed=false}:{params:Params;change:(p:Params)=>void;disabled?:boolean;queued?:boolean;cpus?:number;seed?:boolean}){
 const workers=Number(params.workers??1);
 function number(key:string,text:string){const next={...params};if(!text){delete next[key];if(queued&&key==='chunk_size')next.chunk_size=0;}else{const n=Number(text);if(!Number.isSafeInteger(n)||n<1)return;next[key]=n;}if(key==='workers'&&(!text||Number(text)===1)){if(queued)next.chunk_size=0;else delete next.chunk_size;}change(next);}
 return <fieldset data-testid="magus-generate-options" disabled={disabled}><legend>{t('结构生成')}</legend>
  <label>{t('结构数量')}<input type="number" min={1} max={1000} required={queued} placeholder={seed?t('按种子周期比生成'):'10'} value={params.number===undefined?'':String(params.number)} onChange={e=>number('number',e.currentTarget.value)}/></label>
  <label>{t(seed?'并行线程数':'生成进程数')}<input type="number" min={1} max={cpus} required value={workers} onChange={e=>number('workers',e.currentTarget.value)}/></label>
  {!seed&&workers>1&&<label>{t('每批结构数')}<input type="number" min={1} max={1000} placeholder={t('自动')} value={Number(params.chunk_size)||''} onChange={e=>number('chunk_size',e.currentTarget.value)}/></label>}
  {!queued&&!seed&&<Disclosure data-testid="layer-config-example" summary={<> {t('二维原子层配置示例')}</>}><p>{t('将示例保存为项目配置并绑定。plane 选平面群 1–17；layer 选层群 1–80。')}</p><pre>{`structureType: layer\ndimension: 2\nspg_type: layer\nspacegroup: [2]\nsymbols: [B, N]\nformula: [1, 1]\nmin_n_atoms: 6\nmax_n_atoms: 6\nmin_thickness: 2\nmax_thickness: 5\nthickness_tolerance: 2\nvacuum_thickness: 22\nvolRatio: 3\ndRatio: 0.65`}</pre><small>{t('此版本的 vacuum_thickness 指输出晶胞高度，不是空隙宽度。')}</small></Disclosure>}
  {queued&&<small>{t('所有生成进程使用同一次 CPU 分配，不提交子作业。')}</small>}
 </fieldset>;
}
export function GenerateInputs({inputs,change,disabled}:{inputs:Record<string,string>;change:(v:Record<string,string>)=>void;disabled:boolean}){
 function toggle(name:string,checked:boolean){const next={...inputs};if(checked)next[name]='';else delete next[name];change(next);}
 const blocks=Object.keys(inputs).filter(n=>n.startsWith('blocks/'));
 function addBlock(){for(let i=1;i<=16;i++){const n=`blocks/block-${i}.xyz`;if(!Object.hasOwn(inputs,n)){toggle(n,true);return;}}}
 return <fieldset disabled={disabled}><legend>{t('可选输入')}</legend>{[['formula-pool.txt','使用组成池'],['seed.vasp','使用主客结构种子']].map(([name,label])=><label key={name}><input type="checkbox" disabled={name==='seed.vasp'&&blocks.length>0} checked={Object.hasOwn(inputs,name)} onChange={e=>toggle(name,e.currentTarget.checked)}/>{t(label)}</label>)}
  <button type="button" className="button" disabled={blocks.length>=16||Object.hasOwn(inputs,'seed.vasp')} onClick={addBlock}>{t('添加分子构件')}</button>
  {blocks.length>0&&<section data-testid="molecular-block-options"><p>{t('每个 XYZ 只放一个非周期分子。按下列顺序填写 inputMols；formula 是每种构件的数量。')}</p><pre>{`molMode: true\ninputMols: [${blocks.join(', ')}]\nformula: [${blocks.map(()=>1).join(', ')}]`}</pre>{blocks.length>1&&<Disclosure data-testid="molecular-var-example" summary={<> {t('变组成分子晶体配置示例')}</>}><p>{t('将示例加入绑定的项目配置。formula 的每一行定义一种公式单元；组成池各列给出对应单元的数量。')}</p><pre>{`formulaType: var\nformula: [${blocks.map((_,i)=>`[${blocks.map((__,j)=>i===j?1:0).join(', ')}]`).join(', ')}]\nfull_ele: false`}</pre></Disclosure>}<button type="button" className="button" onClick={()=>toggle(blocks[blocks.length-1],false)}>{t('移除末个分子构件')}</button></section>}</fieldset>;
}
