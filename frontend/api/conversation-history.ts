import type {StudioMethod,StudioRequest,StudioResponse} from '../../contracts/dto/ipc';
import {invoke} from './studio';

type HistoryMethod=Extract<StudioMethod,`conversation.history.${string}`>;
function call<M extends HistoryMethod>(method:M,data:StudioRequest<M>){
 return invoke<StudioResponse<M>>(method,data);
}
export const hasConversationHistory=()=>typeof window!=='undefined'&&window.studio?.conversationHistory===true;
export const conversationHistory={
 page:(data:StudioRequest<'conversation.history.page'>)=>call('conversation.history.page',data),
 directory:(data:StudioRequest<'conversation.history.directory'>)=>call('conversation.history.directory',data),
 locate:(data:StudioRequest<'conversation.history.locate'>)=>call('conversation.history.locate',data),
 detail:(data:StudioRequest<'conversation.history.detail'>)=>call('conversation.history.detail',data),
 search:(data:StudioRequest<'conversation.history.search'>)=>call('conversation.history.search',data),
 archive:(data:StudioRequest<'conversation.history.archive'>)=>call('conversation.history.archive',data),
};
