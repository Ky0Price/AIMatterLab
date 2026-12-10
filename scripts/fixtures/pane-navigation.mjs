import assert from 'node:assert/strict';

// Add document travel without changing the height of the workbench or its panes.
export async function outerScrollRoom(page,top){
 const room=await page.evaluate(top=>{
  let style=document.getElementById('fixture-outer-scroll-room');
  if(top===null){style?.remove();return null;}
  if(!style){
   style=document.createElement('style');style.id='fixture-outer-scroll-room';
   style.textContent='html{overflow-y:auto!important}body{overflow:visible!important}body::after{content:"";position:absolute;top:100vh;left:0;width:1px;height:200px;pointer-events:none}';
   document.head.append(style);
  }
  window.scrollTo({top,behavior:'instant'});
  return {top:window.scrollY,range:document.scrollingElement.scrollHeight-document.scrollingElement.clientHeight};
 },top);
 if(room){assert.equal(room.top,top);assert(room.range>=200,JSON.stringify(room));}
}

export function panePosition(page,pane){
 return page.locator(pane).evaluate(owner=>{
  const scroll=node=>[node.scrollLeft,node.scrollTop];
  const ancestors=[];
  for(let node=owner.parentElement;node;node=node.parentElement)ancestors.push(scroll(node));
  const neighbors=['.titlebar','nav.sidebar','.sidebar-scroll','.workspace-toolbar','.bottom-panel',owner.matches('.chat-scroll')?'.workspace-content':'.chat-scroll'];
  const chrome=neighbors.map(selector=>{
   const node=document.querySelector(selector);
   if(!node?.getClientRects().length)return null;
   const {x,y,width,height}=node.getBoundingClientRect();
   return [x,y,width,height,...scroll(node)];
  });
  return {top:owner.scrollTop,left:owner.scrollLeft,outside:{window:[scrollX,scrollY],document:scroll(document.scrollingElement),ancestors,chrome}};
 });
}

export async function expectPaneLocation(page,pane,before,target){
 await page.waitForFunction(({pane,top})=>Math.abs(document.querySelector(pane)?.scrollTop-top)>1,{pane,top:before.top});
 const visible=await page.locator(pane).evaluate(async(owner,target)=>{
  // Let smooth scrolling finish before reading geometry; no locator auto-scroll.
  let previous=owner.scrollTop,stable=0;
  for(let frame=0;frame<90&&stable<4;frame++){
   await new Promise(requestAnimationFrame);
   stable=owner.scrollTop===previous?stable+1:0;
   previous=owner.scrollTop;
  }
  const item=owner.querySelector(target);
  if(!item?.getClientRects().length)return false;
  const view=owner.getBoundingClientRect(),rect=item.getBoundingClientRect();
  const x=Math.max(0,view.left+owner.clientLeft,rect.left),y=Math.max(0,view.top+owner.clientTop,rect.top);
  const right=Math.min(innerWidth,view.left+owner.clientLeft+owner.clientWidth,rect.right);
  const bottom=Math.min(innerHeight,view.top+owner.clientTop+owner.clientHeight,rect.bottom);
  return right>x&&bottom>y&&[.25,.5,.75].some(part=>item.contains(document.elementFromPoint(x+(right-x)*part,(y+bottom)/2)));
 },target);
 const after=await panePosition(page,pane);
 assert.deepEqual(after.outside,before.outside,`${target} must not scroll or move the shell or neighboring pane`);
 assert.equal(after.left,before.left);
 assert(Math.abs(after.top-before.top)>1,`${target} must move ${pane}`);
 assert(visible,`${target} must be visible in ${pane}`);
}
