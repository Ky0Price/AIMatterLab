import {memo,type RefObject} from 'react';
import type {Conversation} from '../../../contracts/dto/agent';
import type {ConversationActivity} from '../../../contracts/dto/conversation-activity';
import type {BadgeMotion,ConversationActivity as ManagedActivity} from '../../../contracts/dto/managed-compute';
import Tooltip from '../../ui/Tooltip';
import {t} from '../../ui/i18n';
import {ConversationAttentionBadges,type AttentionValue} from './ConversationAttention';
import ConversationMenu from './ConversationMenu';
import ConversationResourceStatus from './ConversationResourceStatus';

export type ConversationRowActions={
 open:(conversation:Conversation)=>void;
 attention:(value:AttentionValue)=>void;
 archive:(conversation:Conversation)=>void;
 organize:(conversation:Conversation,pinned:boolean,groupId?:string|null)=>void;
 rename:(conversation:Conversation)=>void;
 remove:(conversation:Conversation)=>void;
};

type Props={
 conversation:Conversation;
 groups:{id:string;name:string}[];
 activity?:ManagedActivity;
 attention?:ConversationActivity;
 pending:boolean;
 selected:boolean;
 deleting:boolean;
 historyEnabled:boolean;
 motion?:BadgeMotion;
 // The labels use the current locale through t(), so a language change invalidates the memo.
 language:string;
 actions:RefObject<ConversationRowActions>;
};

export default memo(function ConversationRow({conversation,groups,activity,attention,pending,selected,deleting,historyEnabled,motion,actions}:Props){
 return <div className="conversation-row">
  <Tooltip asChild content={conversation.name+(conversation.taskId?' · '+t('已关联计算流程'):'')}>
   <button data-control="row" className={'conversation-item '+(selected?'selected-conversation':'')} aria-current={selected?'true':undefined}
    disabled={deleting} onClick={()=>actions.current.open(conversation)}>
    <span className="conversation-title">{conversation.name}</span>
    <ConversationResourceStatus activity={activity} pending={pending} waiting={!!attention?.pending.length} motion={motion}/>
   </button>
  </Tooltip>
  <ConversationAttentionBadges activity={attention} onSelect={value=>actions.current.attention(value)}/>
  {historyEnabled&&conversation.archived
   ? <button className="text-button" type="button" disabled={deleting} onClick={()=>actions.current.archive(conversation)}>{t('恢复归档会话')}</button>
   : <ConversationMenu conversation={conversation} groups={groups} disabled={!!activity?.replying} deleting={deleting}
     onRename={()=>actions.current.rename(conversation)} onDelete={()=>actions.current.remove(conversation)}
     onOrganize={(pinned,groupId)=>actions.current.organize(conversation,pinned,groupId)} onArchive={historyEnabled?()=>actions.current.archive(conversation):undefined}/>}
 </div>;
});
