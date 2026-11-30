import inventory from '../../../contracts/tools/magus-native-inventory.json';
import {t} from '../../ui/i18n';

export type NativeParams={native_plugin?:unknown;native_ml?:unknown;model_device?:unknown;mode?:unknown};
export function nativeInputs(calculate:boolean,old:Record<string,string>={}){
 const names=['config.yaml','native-models.yaml',...(calculate?['structures.traj']:[])];return Object.fromEntries(names.map(n=>[n,old[n]||'']));
}
export function NativeOptions({calculate,params,change,device=true}:{calculate:boolean;params:NativeParams;change:(p:Record<string,unknown>)=>void;device?:boolean}){
 return <><p>{t('原生插件模式：按项目配置运行，额外模板和数据用项目文件清单绑定。')}</p>
 <label>{t('计算器或连接器')}<select value={String(params.native_plugin||'emt')} onChange={e=>change({...params,native_plugin:e.target.value})}>{[...Object.keys(inventory.calculators),...Object.keys(inventory.connectors)].map(k=><option key={k}>{k}</option>)}</select></label>
 <label><input type="checkbox" checked={params.native_ml===true} onChange={e=>change({...params,native_ml:e.target.checked})}/>{t('使用 MLCalculator（MainCalculator 提供参考标注）')}</label>
 {device&&<label>{t('计算设备')}<select value={String(params.model_device||'cpu')} onChange={e=>change({...params,model_device:e.target.value})}><option value="cpu">CPU</option><option value="cuda">GPU · CUDA</option></select></label>}
 {calculate&&<label>{t('计算模式')}<select value={String(params.mode||'relax')} onChange={e=>change({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{t('结构弛豫')}</option></select></label>}
 <p><code>native-models.yaml</code> · {t('序列化模型从资源登记目录选择，不自动下载。')}</p></>;
}
export default function MagusNativeOptions({calculate,params,inputs,manifest,change}:{calculate:boolean;params:Record<string,unknown>;inputs:Record<string,string>;manifest:boolean;change:(p:Record<string,unknown>,i:Record<string,string>)=>void}){
 const enabled=typeof params.native_plugin==='string';
 return <fieldset><legend>{t('全部原生插件')}</legend><label><input type="checkbox" checked={enabled} onChange={e=>change(e.target.checked?{native_plugin:'emt',native_ml:false,model_device:'cpu',mode:'relax'}:{mode:'relax'},manifest?{}:e.target.checked?nativeInputs(calculate,inputs):{'config.yaml':'',...(calculate?{'structures.traj':''}:{}),'inputFold/EMT/emt.yaml':''})}/>{t('使用原生配置入口')}</label>
 {enabled&&<NativeOptions calculate={calculate} params={params} change={p=>change(p,manifest?{}:inputs)}/>}</fieldset>;
}
