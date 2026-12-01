export const manifestKind='scientific-turn-input',turnIndexKind='scientific-turn-input-by-turn';

export function readTurnInputManifest(catalog,{provider,threadId,turnId}){
 const entry=catalog.get(turnIndexKind,JSON.stringify([provider,threadId,turnId]));
 if(!entry||entry.turnId!==turnId||entry.threadId!==threadId||entry.provider!==provider)return null;
 const row=catalog.get(manifestKind,JSON.stringify([provider,threadId,entry.attemptId]));
 return row?.turnId===turnId&&row.provider===provider&&row.threadId===threadId?row:null;
}
