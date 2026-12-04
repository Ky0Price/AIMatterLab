export type TurnInputDelivery='acknowledged'|'rejected'|'unconfirmed'|'not_sent';
export interface TurnInputManifest {
 provider:string;threadId:string;turnId:string|null;requestId:string;attemptId:string;createdAt:number;
 delivery:TurnInputDelivery;adapter:'dsh'|'acp'|'codex'|null;
 workflow:{taskId:string;parameterRevision:number|null}|null;
 executionObservation:{executionId:string;snapshotSha256:string;observedAt:number|null}|null;
 resources:{id:string;sourceId:string|null;targetSha256:string|null}[];
 skills:{id:string|null;routes?:string[];sha256:string;delivery:'included'|'retained'}[];
 inputs:{kind:'text'|'image'|'unobserved';bytes:number|null;sha256:string|null}[];
 files:{id:string;kind:string;size:number|null}[];
 tools:{scope:'dsh-guarded-names'|'codex-scientific-mcp-names';count:number;sha256:string;names?:string[]}|null;
}
export interface TurnInputIndex {
 conversationId:string;
 entries:{turnId:string;attemptId:string}[];
 unlinked:{attemptId:string;createdAt:number;delivery:TurnInputDelivery}[];
}
