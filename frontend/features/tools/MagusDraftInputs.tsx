import {useId} from 'react';
import type {Artifact} from '../../../contracts/dto/assets';
import {t} from '../../ui/i18n';

export default function MagusDraftInputs({inputs,assets,disabled,change}:{inputs:Record<string,string>;assets:Artifact[];disabled:boolean;change:(name:string,path:string)=>void}){
 const list=useId();
 if(!Object.keys(inputs).length)return null;
 return <fieldset disabled={disabled} data-testid="magus-draft-inputs"><legend>{t('作业输入')}</legend>
  <datalist id={list}>{assets.map(a=><option key={a.id} value={a.path}>{a.name}</option>)}</datalist>
  {Object.entries(inputs).map(([name,path])=><label key={name}>{name.endsWith('/nep.txt')?t('已有 NEP 势文件'):name.endsWith('/train.xyz')?t('带能量和力标签的初始训练集'):(name==='config.yaml'||name==='input.yaml')?t('MAGUS 配置'):t('输入文件')} · <code>{name}</code>
   <input aria-label={name} list={list} value={path} placeholder={t('选择项目资产或填写已授权的源文件路径')} onChange={e=>change(name,e.currentTarget.value)}/>
  </label>)}
 </fieldset>;
}
