export type FrontendFsmActionId = 'home'|'runs'|'tools'|'compute-resources'|'connect-compute'|'skills'|'settings'|'history'|'projects'|'software-updates'|'relations'|'environments'|'ssh'|'search'|'extensions'|'training'|'bias'|'assets'|'deployment'|'new-conversation'|'new-computation';
export type FrontendFsmPlacement = 'sidebar'|'rail'|'workspace-header';
export type FrontendFsmTarget = {kind:'navigate';target:string}|{kind:'action';id:FrontendFsmActionId}|{kind:'draft';prompt:string};

export type FrontendFsmNode = {id:string;label:string;description?:string;position?:{x:number;y:number}};
export type FrontendFsmEdge = {id:string;from:string;to:string;label:string;enabled?:boolean;draft?:string};
export type FrontendFsmButton = {id:string;label:string;placement:FrontendFsmPlacement;action:FrontendFsmTarget;order?:number;enabled?:boolean};
export type FrontendFsmIssue = {
 kind:'edge'|'button';id:string;reference:string;
 reason:'missing-source'|'missing-target'|'missing-action'|'missing-placement'|'missing-builtin-button';
};

type LocalizedChoice<Id> = {id:Id;label:string;labelEn:string};
export type FrontendFsmCatalog = {
 nodes:(LocalizedChoice<string> & {action:FrontendFsmActionId})[];
 actions:LocalizedChoice<FrontendFsmActionId>[];
 placements:LocalizedChoice<FrontendFsmPlacement>[];
 buttons:(FrontendFsmButton & {labelEn:string})[];
 draft:{target:'chat.composer.draft';maxLength:number}|null;
};

export type FrontendFsmSnapshot = {
 revision:number;baseRevision:string;previousBaseRevision:string|null;
 catalog:FrontendFsmCatalog;
 nodes:FrontendFsmNode[];edges:FrontendFsmEdge[];buttons:FrontendFsmButton[];issues:FrontendFsmIssue[];
};

export type FrontendFsmChange =
 |{kind:'put-node';node:FrontendFsmNode}
 |{kind:'put-edge';edge:FrontendFsmEdge}
 |{kind:'put-button';button:FrontendFsmButton}
 |{kind:'remove-node'|'remove-edge'|'remove-button';id:string}
 |{kind:'review-base';baseRevision:string};
export type FrontendFsmEditRequest = {expectedRevision:number;changes:FrontendFsmChange[]};
export type FrontendFsmEditResult = {status:'saved'|'conflict';snapshot:FrontendFsmSnapshot};

export type FrontendFsmActivateRequest = {expectedRevision:number;kind:'edge'|'button';id:string;from?:string};
export type FrontendFsmActivateResult =
 |{status:'ready';target:FrontendFsmTarget}
 |{status:'conflict';snapshot:FrontendFsmSnapshot}
 |{status:'unavailable';snapshot:FrontendFsmSnapshot;reason:'missing'|'disabled'|'incompatible'|'source-changed'};
