function collapsedSummary(item){const closed=item.closest?.('details:not([open])');const summary=closed?.querySelector('summary');return summary&&!summary.contains(item)?summary:null;}
const prefix='studio.reading.v1.';
export function readingKey(provider,threadId){return threadId?JSON.stringify([provider,threadId]):null;}
export function captureReadingPosition(node,follow=false){
 if(!node)return null;
 const top=Math.max(0,node.scrollTop);
 let anchor=null,turnId=null,offset=0;
 if(!follow){
  const bounds=node.getBoundingClientRect?.(),items=node.querySelectorAll?.('[data-message-id]')||[];
  for(const item of items){if(collapsedSummary(item)||item.getClientRects&&!item.getClientRects().length)continue;const rect=item.getBoundingClientRect();if(rect.bottom>(bounds?.top??0)){anchor=item.dataset.messageId;turnId=item.dataset.turnId||null;offset=rect.top-(bounds?.top??0);break;}}
 }
 return {top,follow,anchor,turnId,offset};
}

export function restoreReadingPosition(node,value,{fallbackTop=value?.top}={}){
 if(!node)return value?.follow??true;
 let top=node.scrollHeight;
 if(value&&!value.follow){
  top=fallbackTop??node.scrollTop;
  const rows=[...(node.querySelectorAll?.('[data-message-id]')||[])];
  const anchor=value.anchor&&rows.find(item=>item.dataset.messageId===value.anchor&&(!value.turnId||value.turnId===item.dataset.turnId));
  if(anchor&&node.getBoundingClientRect){const visible=collapsedSummary(anchor)||anchor;top=node.scrollTop+visible.getBoundingClientRect().top-node.getBoundingClientRect().top-value.offset;}
 }
 if(Math.abs(node.scrollTop-top)>.5){if(node.scrollTo)node.scrollTo({top,behavior:'auto'});else node.scrollTop=top;}
 return value?.follow??true;
}

export function captureHistoryPrepend(node){
 const sample=captureReadingPosition(node);
 return sample&&{sample,height:node.scrollHeight};
}

export function restoreHistoryPrepend(node,prepend){
 // Native anchoring or scrolling may have already adjusted the viewport. A
 // commit must not undo that movement using an older sample.
 if(!node||!prepend||Math.abs(node.scrollTop-prepend.sample.top)>1)return false;
 restoreReadingPosition(node,prepend.sample,{fallbackTop:node.scrollTop+Math.max(0,node.scrollHeight-prepend.height)});
 return true;
}

export function createReadingPositions(storage){
 const values=new Map();
 function read(key){if(!key)return null;if(values.has(key))return values.get(key);try{const value=JSON.parse(storage().getItem(prefix+key)||'null');if(value&&Number.isFinite(value.top)&&typeof value.follow==='boolean'){values.set(key,value);return value;}}catch{}return null;}
 function save(key,node,follow){
  if(!key||!node)return null;
  const value=captureReadingPosition(node,follow),previous=values.get(key);
  const {top,anchor,turnId,offset}=value;
  values.set(key,value);
  const skipPersist=follow&&previous?.follow===true||!follow&&previous&&!previous.follow&&previous.top===top&&previous.anchor===anchor&&previous.turnId===turnId&&previous.offset===offset;
  if(!skipPersist){try{storage().setItem(prefix+key,JSON.stringify(value));}catch{}}
  return value;
 }
 function restore(key,node){return restoreReadingPosition(node,read(key));}
 function discard(key){values.delete(key);try{storage().removeItem(prefix+key);}catch{}}
 return {read,save,restore,discard};
}
