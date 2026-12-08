import type {AgentProvider} from '../../../contracts/dto/agent';
import type {UiDiagnostic} from './ui-diagnostics.mjs';
export interface DiagnosticRepairRequest {
 taskId:string;
 provider:AgentProvider;
 threadId:string;
 text:string;
 operationRef?:string|null;
 summary?:string;
 evidence?:Record<string,any>|null;
}
export function diagnosticRepairEvidence(record:UiDiagnostic,task:any,run?:any):Record<string,any>|null;
export function diagnosticAttachmentPrompt(record:{operationReference?:string|null;context?:any;resolution?:any}|UiDiagnostic,task:any,diagnosticId:string):string;
export function generalDiagnosticEvidence(record:UiDiagnostic,surface?:string):Record<string,any>|null;
export function generalDiagnosticAttachmentPrompt(record:{operationReference?:string|null;raw?:string}|UiDiagnostic,diagnosticId?:string|null):string;
export function diagnosticRepairRequest(record:UiDiagnostic,task:any,run?:any):DiagnosticRepairRequest|null;
