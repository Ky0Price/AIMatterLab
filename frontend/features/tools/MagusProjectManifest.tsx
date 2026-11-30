import {t} from '../../ui/i18n';

export default function MagusProjectManifest({value,change,disabled=false}:{value:string|undefined;change:(next:string|undefined)=>void;disabled?:boolean}){
 return <fieldset disabled={disabled}><legend>{t('项目输入清单')}</legend>
  <label><input type="checkbox" checked={value!==undefined} onChange={e=>change(e.target.checked?'':undefined)}/>{t('从清单绑定本次作业的全部输入')}</label>
  {value!==undefined&&<><label>{t('清单在计算资源上的绝对路径')}<input required value={value} onChange={e=>change(e.currentTarget.value)} placeholder="/project/inputs/magus-inputs.json"/></label>
  <small>{t('清单中的源文件相对于清单目录；创建草稿时按项目授权复制快照。')}</small></>}
 </fieldset>;
}
