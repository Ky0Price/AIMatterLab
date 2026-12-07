import {Clock,LoaderCircle} from 'lucide-react';
import type {BadgeMotion,ConversationActivity,ResourceBadge} from '../../../contracts/dto/managed-compute';
import {t} from '../../ui/i18n';
import './conversation-resources.css';

const labels = {idle:'空闲',running:'作业运行中',queued:'作业排队中',unknown:'状态待核对',offline:'连接已断开'};
function badgeTitle(badge:ResourceBadge,pending:boolean) {
  const observed = badge.observedAt ? ' · '+t('最近核对')+' '+new Date(badge.observedAt*1000).toLocaleString() : '';
  return badge.label+' · '+(badge.workspaceRoot??badge.profileId)+' · '+t(labels[badge.status])+observed+(pending?' · '+t('状态待核对'):'');
}
function displayLabel(badge:ResourceBadge,badges:ResourceBadge[]) {
  const peers=badges.filter(other=>other.label===badge.label&&other!==badge);
  if(!peers.length)return badge.label;
  const path=badge.workspaceRoot;
  if(!path)return badge.label+' · '+badge.profileId;
  const parts=path.split('/').filter(Boolean);
  for(let count=1;count<=parts.length;count++){
    const suffix=parts.slice(-count).join('/');
    if(peers.every(peer=>peer.workspaceRoot?.split('/').filter(Boolean).slice(-count).join('/')!==suffix))
      return badge.label+' · '+suffix;
  }
  return badge.label+' · '+path+' · '+badge.profileId;
}
export default function ConversationResourceStatus({activity,motion='wave',pending=false,waiting=false}:{activity?:ConversationActivity;motion?:BadgeMotion;pending?:boolean;waiting?:boolean}) {
  if (!activity) return null;
  const wake = activity.nextWakeAt ? t('下次唤醒')+' · '+new Date(activity.nextWakeAt*1000).toLocaleString() : null;
  return <span className="conversation-resource-status" data-motion={pending?undefined:motion}>
    <span className="conversation-resource-badges">{activity.badges.map(badge=><span key={badge.badgeKey??badge.profileId} className="conversation-resource-badge" data-color={badge.color} data-status={badge.status} title={badgeTitle(badge,pending)} aria-label={badgeTitle(badge,pending)}>{displayLabel(badge,activity.badges)}</span>)}</span>
    {pending?<span className="conversation-work-icon" role="img" aria-label={t('状态待核对')} title={t('状态待核对')}><Clock size={15}/></span>
      :activity.replying&&!waiting?<span className="conversation-work-icon" role="img" aria-label={t('Agent 正在工作')} title={t('Agent 正在工作')}><LoaderCircle size={15} className="conversation-turn-spinner"/></span>
      :wake?<span className="conversation-work-icon" role="img" aria-label={wake} title={wake}><Clock size={15}/></span>:null}
  </span>;
}
