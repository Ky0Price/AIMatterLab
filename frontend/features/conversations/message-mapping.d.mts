import type {ChatAttachmentRef} from '../../../contracts/dto/chat-attachments';
export type ItemMessage={files?:ChatAttachmentRef[];id:string;role:string;text:string;turnId?:string;itemId?:string;clientUserMessageId?:string;deferredDetail?:boolean;toolName?:string;activity?:any};
export type MessageDelta={id:string;turnId?:string;delta:string};
export function messageForItem(item:any):ItemMessage|null;
export function messageKey(message:ItemMessage):string;
export function keepToolMessageReceipt(saved:ItemMessage|undefined,incoming:ItemMessage):boolean;
export function upsertItemMessage<T extends ItemMessage>(messages:T[],item:any,turnId?:string):(T|ItemMessage)[];
export function appendMessageDeltas<T extends ItemMessage>(messages:T[],batch:MessageDelta[]):(T|ItemMessage)[];
export function replayMessages(turns?:any[]):ItemMessage[];
