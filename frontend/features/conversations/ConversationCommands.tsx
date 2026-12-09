import {useRef} from 'react';
import {MessageSquare,Search} from 'lucide-react';
import {t} from "../../ui/i18n";
import {shortcutLabel} from '../../app/workspace-shortcuts';
export default function ConversationCommands({query,blocked,onDismiss,onNewConversation,onShowConversations}:{query:string;blocked:boolean;onDismiss:()=>void;onNewConversation:()=>void;onShowConversations:()=>void}){
 const current=useRef({blocked,onDismiss,onNewConversation,onShowConversations}),used=useRef(false);current.current={blocked,onDismiss,onNewConversation,onShowConversations};
 const newConversationShortcut=shortcutLabel('conversation');
 const actions=[{id:'conversation',label:'新对话',aliases:['new chat','new conversation','Ctrl+N',newConversationShortcut],Icon:MessageSquare},{id:'list',label:'搜索会话',aliases:['chat list','conversations','archive','history','历史','归档'],Icon:Search}] as const;
 function activate(id:typeof actions[number]['id']){const owner=current.current;if(owner.blocked||used.current)return;used.current=true;owner.onDismiss();if(id==='list')owner.onShowConversations();else owner.onNewConversation();}
 const search=query.trim().toLocaleLowerCase();
 return <>{actions.filter(action=>[action.label,t(action.label),...action.aliases].some(label=>label.toLocaleLowerCase().includes(search))).map(action=><button data-control="row" key={action.id} disabled={blocked} onClick={()=>activate(action.id)}><action.Icon size={17} aria-hidden="true"/>{t(action.label)}{action.id==='conversation'&&<kbd aria-hidden="true">{newConversationShortcut}</kbd>}</button>)}</>;
}
