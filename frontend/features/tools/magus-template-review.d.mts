import type {Document} from 'yaml';
import type {AuthorOperation} from './magus-authoring.mjs';
import type {SelectedChatFile} from '../../../contracts/dto/chat-attachments';
export function stageTemplateFiles(doc:Document|undefined,operation:AuthorOperation,mode:string):string[];
export function reviewableText(text:unknown):text is string;
export function magusReviewAttachment(source:{yaml:string;templates?:Record<string,string>},expected:string[],checked:string[]):{files:{name:string;text:string}[];excluded:{name:string;reason:'missing'|'unsafe'|'size'|'not-selected'}[];attachment?:SelectedChatFile};
