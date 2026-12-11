export type InlineMarkup={type:'text'|'code';text:string}|{type:'strong';children:InlineMarkup[]};

export type MessageBlock={type:'heading';level:number;text:string}|{type:'table';header:string[];align:('left'|'center'|'right'|null)[];rows:string[][]}|{type:'paragraph';text:string}|{type:'code';text:string;closed:boolean;magusDraft?:string}|{type:'ol';start:number;items:string[]}|{type:'ul';start:number;items:string[]};

export function inlineMarkup(text:string,depth?:number):InlineMarkup[];

export function messageMarkup(raw:string):MessageBlock[];
