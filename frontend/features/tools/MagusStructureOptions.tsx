import {AnalysisOptions} from './MagusAnalysis';
import {t} from '../../ui/i18n';

const operators='cutandsplice replaceball soft perm lattice ripple slip rotate rattle formula chainslide chainorder guestperiod guestmodulation'.split(' ');
type Params=Record<string,string|number|boolean>;
export default function MagusStructureOptions({kind,params,change,disabled=false,selectTool}:{kind:'mutate'|'tool';params:Params;change:(p:Params)=>void;disabled?:boolean;selectTool?:(mode:string)=>void}){
 if(kind==='tool')return <>{selectTool&&<label>{t('工具操作')}<select disabled={disabled} value={String(params.mode??'inputslab')} onChange={e=>selectTool(e.currentTarget.value)}><option value="analyze">{t('代际统计')}</option><option value="inputslab">{t('表面切层')}</option><option value="getslab">{t('板层合并')}</option><option value="mine-substrate">{t('衬底对称性分析')}</option></select></label>}
  {params.mode==='analyze'?<AnalysisOptions params={params} change={change} disabled={disabled}/>:params.mode==='getslab'?<p>{t('使用表面配置、层轨迹和参考板层生成 VASP 结构。')}</p>:params.mode==='mine-substrate'?<p>{t('读取层轨迹的最后一帧，分析沿 [001] 的投影与候选层群。')}</p>:<label>{t('分数坐标 z 切层边界（逗号分隔）')}<input disabled={disabled} required value={String(params.slices??'')} onChange={e=>change({...params,slices:e.currentTarget.value})}/></label>}</>;
 const selected=String(params.operators??'').split(',').filter(Boolean);
 return <fieldset disabled={disabled} data-testid="magus-mutation-options"><legend>{t('变异算子')}</legend>
  <p>{t('独立变异等概率抽取勾选的算子；振幅、位移范围等参数在项目配置中设置。')}</p>
   <div className="resource-tool-grid">{operators.map(op=><label key={op}><input type="checkbox" value={op} checked={selected.includes(op)} onChange={e=>change({...params,operators:(e.currentTarget.checked?[...selected,op]:selected.filter(s=>s!==op)).join(',')})}/>{op}</label>)}</div>
  <label>{t('子代结构数')}<input type="number" min={1} max={1000} required value={Number(params.number)||''} onChange={e=>change({...params,number:Number(e.currentTarget.value)})}/></label>
 </fieldset>;
}
