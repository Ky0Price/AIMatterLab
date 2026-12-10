import {magusText} from '../../ui/magus-text';
import inventory from '../../../contracts/tools/magus-native-inventory.json';

export type NativeParams={native_plugin?:unknown;native_ml?:unknown;model_device?:unknown;mode?:unknown};
export function nativeInputs(calculate:boolean,old:Record<string,string>={}){
 const names=['config.yaml','native-models.yaml',...(calculate?['structures.traj']:[])];return Object.fromEntries(names.map(n=>[n,old[n]||'']));
}
export function NativeOptions({calculate,params,change,device=true}:{calculate:boolean;params:NativeParams;change:(p:Record<string,unknown>)=>void;device?:boolean}){
 return <><p>{magusText('native.help')}</p>
 <label>{magusText('copy.c250266f6cce')}<select value={String(params.native_plugin||'emt')} onChange={e=>change({...params,native_plugin:e.target.value})}>{[...Object.keys(inventory.calculators),...Object.keys(inventory.connectors)].map(k=><option key={k}>{k}</option>)}</select></label>
 <label><input type="checkbox" checked={params.native_ml===true} onChange={e=>change({...params,native_ml:e.target.checked})}/>{magusText('native.ml')}</label>
 {device&&<label>{magusText('copy.2ba569c9b4c8')}<select value={String(params.model_device||'cpu')} onChange={e=>change({...params,model_device:e.target.value})}><option value="cpu">CPU</option><option value="cuda">GPU · CUDA</option></select></label>}
 {calculate&&<label>{magusText('copy.322f17fa82d4')}<select value={String(params.mode||'relax')} onChange={e=>change({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{magusText('copy.798c37b49099')}</option></select></label>}
 <p><code>native-models.yaml</code> · {magusText('native.models')}</p></>;
}
export default function MagusNativeOptions({calculate,params,inputs,manifest,change}:{calculate:boolean;params:Record<string,unknown>;inputs:Record<string,string>;manifest:boolean;change:(p:Record<string,unknown>,i:Record<string,string>)=>void}){
 const enabled=typeof params.native_plugin==='string';
 return <fieldset><legend>{magusText('native.title')}</legend><label><input type="checkbox" checked={enabled} onChange={e=>change(e.target.checked?{native_plugin:'emt',native_ml:false,model_device:'cpu',mode:'relax'}:{mode:'relax'},manifest?{}:e.target.checked?nativeInputs(calculate,inputs):{'config.yaml':'',...(calculate?{'structures.traj':''}:{}),'inputFold/EMT/emt.yaml':''})}/>{magusText('native.enable')}</label>
 {enabled&&<NativeOptions calculate={calculate} params={params} change={p=>change(p,manifest?{}:inputs)}/>}</fieldset>;
}
