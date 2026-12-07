import {useEffect,useRef,useState} from 'react';
import type {ResourceWorkspaceReference,WorkspaceMigrationHistory as HistoryPage} from '../../../contracts/dto/compute';
import {resourceWorkspaces} from '../../api/compute-resources';
import {operationErrorMessage} from '../../api/operation-diagnostics';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import {statusLabel} from '../../ui/StatusBadge';
import {t} from '../../ui/i18n';

const kinds:Record<string,string>={'managed-schedule':'定时计划','roadmap-state':'计算流程图','workflow-execution':'工具组流程'};

export default function WorkspaceMigrationHistory({target,root,isCurrent}:{target:ResourceWorkspaceReference;root:string;isCurrent:()=>boolean}){
 const [history,setHistory]=useState<Pick<HistoryPage,'items'|'total'|'truncated'>|null>(null);
 const [pending,setPending]=useState(false),[failure,setFailure]=useState('');
 const mounted=useRef(false),flight=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const current=()=>mounted.current&&isCurrent();
 async function readHistory(offset:number){
  if(flight.current||!current())return;
  flight.current=true;setPending(true);setFailure('');
  try{
   const result=await resourceWorkspaces.migrationHistory({...target,directory:root,offset});
   if(!current())return;
   if(!result||result.root!==root||result.offset!==offset||!Number.isSafeInteger(result.total)||
      !Array.isArray(result.items)||result.total<offset+result.items.length||result.truncated&&!result.items.length){
    throw Error('workspace_migration_history_unavailable');
   }
   const {items,total,truncated}=result;
   setHistory(previous=>({total,truncated,items:offset&&previous?[...previous.items,...items]:items}));
  }catch{
   if(current())setFailure(operationErrorMessage('compute.workspace-migration-history',Error('workspace_migration_history_unavailable'),t('未能读取旧服务接管记录。')));
  }finally{flight.current=false;if(current())setPending(false);}
 }
 const next=history?.items.length??0;
 return <Disclosure data-testid="workspace-migration-history" summary={t('旧服务接管记录')}
  onToggle={event=>{if(event.currentTarget.open&&!history&&!failure)void readHistory(0);}}>
  {history&&<>
   <p>{t('共 {count} 条可查看的旧计划和流程记录',{values:{count:history.total}})}</p>
   {!!history.items.length&&<ul>{history.items.map(item=><li key={JSON.stringify([item.sourceRoot,item.kind,item.id])}>
    <strong>{t(kinds[item.kind]||item.kind)}</strong> · {t('原记录标识')} <code>{item.id}</code>
    <div>{t('原服务目录')} · <code>{item.sourceRoot}</code></div>
    <div>{t('最后记录状态')} · {statusLabel(item.lastStatus)} · {t(item.trackingLost?'追踪已中断':'追踪记录已接管')}</div>
   </li>)}</ul>}
  </>}
  {pending&&<Notice compact>{t('正在读取旧服务接管记录…')}</Notice>}
  {failure&&<Notice severity="warning" compact>{failure}</Notice>}
  {(failure||history?.truncated)&&<Button disabled={pending} onClick={()=>void readHistory(next)}>
   {t(failure?'重试读取接管记录':'继续读取接管记录')}
  </Button>}
 </Disclosure>;
}
