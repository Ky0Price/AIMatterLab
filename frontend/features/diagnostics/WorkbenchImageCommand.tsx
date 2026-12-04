import {useId,useRef} from 'react';
import {Camera} from 'lucide-react';
import {markOperationError} from '../../api/operation-diagnostics';
import {saveWorkbenchImage} from '../../api/diagnostics';
import {type WorkbenchImageResult} from '../../../contracts/dto/diagnostics';
import {t} from "../../ui/i18n";
export function afterWorkbenchPaint():Promise<void>{return new Promise((resolve,reject)=>{let first=0,second=0;const timer=setTimeout(()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);reject(Error('工作台尚未完成绘制，未采集图像'));},2000);first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{clearTimeout(timer);resolve();});});});}
export default function WorkbenchImageCommand({query,busy,onDismiss,onBusy,onSaved,onError}:{query:string;busy:boolean;onDismiss:()=>void;onBusy:(value:boolean)=>void;onSaved:(value:WorkbenchImageResult)=>void;onError:(error:unknown)=>void}){
 const active=useRef(false),scope=useId();if(query&&!['保存当前工作台图像','诊断','图像','PNG','diagnostic','image','save workbench'].some(value=>value.toLowerCase().includes(query.toLowerCase())))return null;
 async function save(){if(active.current||busy)return;active.current=true;onBusy(true);onDismiss();try{await afterWorkbenchPaint();const result=await saveWorkbenchImage();if(result?.status==='saved')onSaved(result);}catch(error){onError(markOperationError('workbench.save-image',error));}finally{active.current=false;onBusy(false);}}
 return <button data-control="row" data-testid="save-workbench-image" disabled={busy} onClick={()=>void save()}
  aria-label={t('保存当前工作台图像…')} aria-describedby={scope}>
  <Camera size={17} aria-hidden="true"/>
  <span className="workbench-image-command-copy">{t('保存当前工作台图像…')}<small id={scope}>{t('诊断 PNG · 仅当前可见工作台，不上传')}</small></span>
 </button>;
}
