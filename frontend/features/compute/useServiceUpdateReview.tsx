import {useEffect,useRef,useState} from 'react';
import type {ServiceUpdateReview} from '../../../contracts/dto/compute';
import {ConfirmDialog} from '../../ui/ConfirmDialog';
import Notice from '../../ui/Notice';
import {t} from '../../ui/i18n';
import {serviceRejectedCode} from '../terminal/ssh-service-presentation';

type ReviewScope={key:string};
type PendingReview={review:ServiceUpdateReview;scope:ReviewScope;resolve:(approved:boolean)=>void};

const staleReview=(code:string)=>code==='service_update_review_changed'||code==='service_update_review_required';
export const retryableUpdateReview=(code:string)=>staleReview(code)||code==='service_update_inventory_unavailable';

function verifyReview(review:ServiceUpdateReview){
 if(typeof review?.approvalId!=='string'||!review.approvalId||
   ![review.totalCount,review.unfinishedCount,review.lossCount].every(count=>Number.isSafeInteger(count)&&count>=0)||
   review.unfinishedCount>review.totalCount||review.lossCount>review.totalCount||
   review.level!==(review.lossCount?'danger':review.unfinishedCount?'warning':'ready'))throw Error('service_update_inventory_unavailable');
 return review;
}

// An approval exists only while its original connection and service are still on screen.
export function useServiceUpdateReview(targetKey:string,targetName:string){
 const latest=useRef<ReviewScope>({key:targetKey});
 if(latest.current.key!==targetKey)latest.current={key:targetKey};
 const scope=latest.current;
 const pending=useRef<PendingReview|null>(null);
 const [view,setView]=useState<PendingReview|null>(null);
 const [retryScope,setRetryScope]=useState<ReviewScope|null>(null);
 useEffect(()=>()=>{
  const previous=pending.current;
  if(previous?.scope===scope){pending.current=null;previous.resolve(false);}
 },[scope]);
 function answer(request:PendingReview,approved:boolean){
  if(pending.current!==request)return;
  pending.current=null;setView(null);
  request.resolve(approved&&latest.current===request.scope);
 }
 async function reviewAndUpdate<T>(current:()=>boolean,read:()=>Promise<ServiceUpdateReview>,update:(approvalId:string)=>Promise<T>):Promise<T|undefined>{
  const active=()=>!!scope.key&&latest.current===scope&&current();
  if(!active())return;
  setRetryScope(null);
  let retriedWithoutConfirmation=false;
  while(active()){
   let review:ServiceUpdateReview;
   try{review=verifyReview(await read());}
   catch(error){
    if(!active())return;
    const code=serviceRejectedCode(error)||'service_update_inventory_unavailable';
    if(retryableUpdateReview(code))setRetryScope(scope);
    throw Error(code);
   }
   if(!active())return;
   if(review.level!=='ready'){
    const accepted=await new Promise<boolean>(resolve=>{
     const request={review,scope,resolve};pending.current=request;setView(request);
    });
    if(!accepted||!active())return;
    retriedWithoutConfirmation=false;
   }
   try{
    const result=await update(review.approvalId);
    if(current())return result;
    return;
   }
   catch(error){
    if(!current())return;
    const code=serviceRejectedCode(error);
    // A rejected review did not switch the service. Recheck the inventory once without another click.
    if(staleReview(code)&&active()&&!retriedWithoutConfirmation){retriedWithoutConfirmation=review.level==='ready';continue;}
    if(active()&&retryableUpdateReview(code))setRetryScope(scope);
    throw error;
   }
  }
 }
 const request=view&&view===pending.current&&view.scope===scope?view:null;
 const review=request?.review;
 const danger=review?.level==='danger';
 const message=review&&(danger
  ?review.lossCount===review.totalCount?t('此次升级会导致所有任务追踪失效'):t('此次升级会导致 {count} 项任务追踪失效',{values:{count:review.lossCount}})
  :t('{count} 项任务未完成，升级可能导致任务追踪失效',{values:{count:review.unfinishedCount}}));
 const dialog=request&&review&&<ConfirmDialog title={t('确认强制升级作业服务')} target={targetName} confirmLabel={t('强制升级')}
  tone={danger?'danger':'default'} testId="service-update-force" contentTestId="service-update-review" dismissOnBackdrop={false}
  onCancel={()=>answer(request,false)} onConfirm={()=>answer(request,true)}
  consequence={<Notice severity={danger?'error':'warning'} data-testid="service-update-risk">
   <p>{message}</p>
   {!!review.tasks?.length&&<ul>{review.tasks.map((task,index)=><li key={task.id+':'+index}>{task.name||task.id}
    {danger&&review.lossCount!==review.totalCount&&task.trackingLost&&<> · <small>{t('追踪将失效')}</small></>}</li>)}</ul>}
   {review.tasksTruncated&&<p>{t('这里仅列出部分可查看任务，警示数量按全部任务统计。')}</p>}
  </Notice>}/>;
 return {reviewAndUpdate,dialog,retry:retryScope===scope};
}
