type Alignment=Pick<ScrollIntoViewOptions,'block'|'behavior'>;
const pixels=(value:string)=>parseFloat(value)||0;

/** Scroll the named owner, not intermediate clipping wrappers or the document. */
export function scrollInPane(target:HTMLElement,pane:HTMLElement|null,{block='start',behavior='auto'}:Alignment,topInset=0){
 // Standalone views without a workbench pane must still be able to reach the target.
 if(!pane){target.scrollIntoView({block,inline:'nearest',behavior});return;}
 if(!pane.contains(target)||!pane.clientHeight||!target.getClientRects().length)return;
 const bounds=target.getBoundingClientRect(),style=getComputedStyle(target);
 const paneTop=pane.getBoundingClientRect().top+pane.clientTop;
 const top=Math.max(0,paneTop+Math.max(topInset,pixels(style.scrollMarginTop)));
 const bottom=Math.min(window.innerHeight,paneTop+pane.clientHeight)-pixels(style.scrollMarginBottom);
 if(bottom<=top)return;
 const start=bounds.top-top,end=bounds.bottom-bottom;
 // For nearest, leave a fully visible target (or one spanning the viewport) alone.
 const nearest=start<0&&end<0?Math.max(start,end):start>0&&end>0?Math.min(start,end):0;
 const delta=block==='start'?start:block==='center'?(start+end)/2:block==='end'?end:nearest;
 pane.scrollTo({top:Math.max(0,Math.min(pane.scrollHeight-pane.clientHeight,pane.scrollTop+delta)),behavior});
}

export function scrollInWorkspace(target:HTMLElement,alignment:Alignment){
 const pane=target.closest<HTMLElement>('.workspace-content');
 // The pinned workflow header overlays fields in the same pane, including pyGAS.
 const heading=target.closest('.agent-task-page')?.querySelector<HTMLElement>(':scope > .workflow-pinned-heading:not([data-roadmap-scroll="natural"])');
 const inset=heading&&pane?.contains(heading)&&!heading.contains(target)&&getComputedStyle(heading).position==='sticky'?heading.offsetHeight:0;
 scrollInPane(target,pane,alignment,inset);
}
