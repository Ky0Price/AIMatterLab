export type ReadingPosition={top:number;follow:boolean;anchor:string|null;turnId?:string|null;offset:number};
export function readingKey(provider:string,threadId:string|null):string|null;
export function captureReadingPosition(node:HTMLElement|null,follow?:boolean):ReadingPosition|null;
export function restoreReadingPosition(node:HTMLElement|null,value:ReadingPosition|null,options?:{fallbackTop?:number}):boolean;
export type HistoryPrepend={sample:ReadingPosition;height:number};
export function captureHistoryPrepend(node:HTMLElement|null):HistoryPrepend|null;
export function restoreHistoryPrepend(node:HTMLElement|null,prepend:HistoryPrepend|null):boolean;
export function createReadingPositions(storage:()=>Storage):{
 read(key:string|null):ReadingPosition|null;
 save(key:string|null,node:HTMLElement|null,follow:boolean):ReadingPosition|null;
 restore(key:string|null,node:HTMLElement|null):boolean;
 discard(key:string|null):void;
};
