import {magusText} from '../../ui/magus-text';

export default function MagusProjectManifest({value,change,disabled=false}:{value:string|undefined;change:(next:string|undefined)=>void;disabled?:boolean}){
 return <fieldset disabled={disabled}><legend>{magusText('manifest.title')}</legend>
  <label><input type="checkbox" checked={value!==undefined} onChange={e=>change(e.target.checked?'':undefined)}/>{magusText('manifest.use')}</label>
  {value!==undefined&&<><label>{magusText('manifest.path')}<input required value={value} onChange={e=>change(e.currentTarget.value)} placeholder="/project/inputs/magus-inputs.json"/></label>
  <small>{magusText('manifest.help')}</small></>}
 </fieldset>;
}
