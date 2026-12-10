import {magusText} from '../../ui/magus-text';
import {useId} from 'react';
import type {Artifact} from '../../../contracts/dto/assets';

export default function MagusDraftInputs({inputs,assets,disabled,change,offline=false}:{inputs:Record<string,string>;assets:Artifact[];disabled:boolean;offline?:boolean;change:(name:string,path:string)=>void}){
 const list=useId();
 if(!Object.keys(inputs).length)return null;
 return <fieldset disabled={disabled} data-testid="magus-draft-inputs"><legend>{magusText('copy.3a2d679809c5')}</legend>
  <datalist id={list}>{assets.map(a=><option key={a.id} value={a.path}>{a.name}</option>)}</datalist>
  {Object.entries(inputs).map(([name,path])=><label key={name}>{name.endsWith('/nep.txt')?magusText('copy.3e42303211de'):name.endsWith('/train.xyz')?magusText('copy.275e4765deb2'):(name==='config.yaml'||name==='input.yaml')?magusText('input.config'):name==='structures.traj'?magusText('input.traj'):magusText('copy.0b6979fa5ddc')} · <code>{name}</code>
   <input aria-label={name} list={list} value={path} placeholder={offline?magusText('input.offlinePath'):magusText('copy.9e703bcc38d4')} onChange={e=>change(name,e.currentTarget.value)}/>
  </label>)}
 </fieldset>;
}
