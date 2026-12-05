import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import ts from 'typescript';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const css=fs.readFileSync(new URL('../../frontend/app/layout.css',import.meta.url),'utf8');
const edge=process.platform==='win32'&&['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].some(file=>fs.existsSync(file));
const channel=process.env.STUDIO_BROWSER_CHANNEL??(edge?'msedge':null);
const browserOptions={skip:channel?false:'A headless Chromium-compatible browser is required',timeout:30_000};

async function withPage(run){
  const {chromium}=process.env.STUDIO_PLAYWRIGHT_MODULE
    ?await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href):await import('playwright');
  const browser=await chromium.launch({channel,headless:true});
  try{await run(await browser.newPage());}finally{await browser.close();}
}

test('ea832a91: actionable notifications follow the active dialog and remain reachable by keyboard',browserOptions,()=>withPage(async page=>{
  const root=fileURLToPath(new URL('../..',import.meta.url));
  const bundle=await build({
    absWorkingDir:root,bundle:true,format:'iife',jsx:'automatic',write:false,outfile:'toast-fixture.js',
    define:{'process.env.NODE_ENV':JSON.stringify('production')},
    stdin:{loader:'tsx',resolveDir:root,contents:`
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {Modal} from './frontend/ui/Dialogs';
      import {ToastProvider,useToast} from './frontend/ui/Toast';

      function Fixture({depth,severity,message,index}){
        const [open,setOpen]=useState(depth);
        const notify=useToast();
        window.closeTop=()=>flushSync(()=>setOpen(count=>count-1));
        const announce=()=>notify.show({severity,message,duration:30000,testId:'historical-toast',
          action:{label:'Acknowledge',onClick:()=>window.toastActions.push(index)}});
        return Array.from({length:open},(_,row)=><Modal key={row} title={'Fixture dialog '+row}
          onClose={()=>setOpen(count=>count-1)}>
          <button id={'announce-'+row} onClick={announce}>Announce</button>
        </Modal>);
      }
      const host=createRoot(document.querySelector('#root'));
      window.openToastFixture=input=>{
        window.toastActions=[];
        flushSync(()=>host.render(<ToastProvider key={input.index}><Fixture {...input}/></ToastProvider>));
      };
    `},
    plugins:[{name:'read-dialog-and-toast',setup(builder){
      builder.onLoad({filter:/frontend[/\\]ui[/\\](?:Toast|Dialogs)\.tsx$/},({path})=>({contents:fs.readFileSync(path,'utf8'),loader:'tsx'}));
    }}]
  });
  const files=extension=>bundle.outputFiles.find(file=>file.path.endsWith(extension)).text;
  await page.setContent(`<style>${files('.css')}</style><div id="root"></div>`);
  await page.addScriptTag({content:files('.js')});
  const queued=()=>page.evaluate(()=>{
    const notice=document.querySelector('[data-testid="historical-toast"]');
    return {owner:notice?.closest('[role="dialog"]')?.querySelector('h2')?.textContent??null,
      text:notice?.querySelector('.app-toast-message')?.textContent??null,dialogs:document.querySelectorAll('[role="dialog"]').length,
      actions:window.toastActions};
  });
  await checkGenerated(async ({pick,index})=>{
    const depth=pick([1,2]),severity=pick(['info','success','error']),message=pick(['已保存','Confirmed','保持原文件'])+' '+index;
    await page.evaluate(input=>window.openToastFixture(input),{depth,severity,message,index});
    const notify=()=>page.evaluate(id=>document.querySelector('#announce-'+id).click(),depth-1);
    await notify();
    await page.getByTestId('historical-toast').waitFor();
    assert.deepEqual(await queued(),{owner:'Fixture dialog '+(depth-1),text:message,dialogs:depth,actions:[]});
    const action=page.getByRole('button',{name:'Acknowledge',exact:true});
    await action.focus();
    assert.equal(await action.evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await queued(),{owner:null,text:null,dialogs:depth,actions:[index]});
    await notify();
    await page.getByTestId('historical-toast').waitFor();
    await page.evaluate(()=>window.closeTop());
    await page.waitForFunction(owner=>{
      const notice=document.querySelector('[data-testid="historical-toast"]');
      return notice&&((notice.closest('[role="dialog"]')?.querySelector('h2')?.textContent??null)===owner);
    },depth===2?'Fixture dialog 0':null);
    assert.deepEqual(await queued(),{owner:depth===2?'Fixture dialog 0':null,text:message,dialogs:depth-1,actions:[index]});
  });
}));

test('34e81527: the conversation menu keeps keyboard focus inside its dialog and restores the trigger',browserOptions,()=>withPage(async page=>{
  const menuSource=new URL('../../frontend/features/conversations/ConversationMenu.tsx',import.meta.url);
  const bundle=await build({
    absWorkingDir:fileURLToPath(new URL('../..',import.meta.url)),bundle:true,format:'iife',jsx:'automatic',write:false,
    define:{'process.env.NODE_ENV':JSON.stringify('production')},outfile:'menu-fixture.js',
    stdin:{loader:'tsx',resolveDir:fileURLToPath(new URL('../..',import.meta.url)),contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import ConversationMenu from './frontend/features/conversations/ConversationMenu';
      import {Modal} from './frontend/ui/Dialogs';
      const host=createRoot(document.querySelector('#root'));
      window.renderMenu=({inDialog,group,index,name,scroll})=>{
        window.menuCloseCount=0;
        const trigger=<div id="scroller" style={{overflow:'auto',height:'150px',width:'330px'}}>
          <div style={{height:'70px'}}/>
          <ConversationMenu {...group?{group:{id:'group-'+index,name}}:
            {conversation:{id:'chat-'+index,name},groups:[],onRename(){},onOrganize(){}}} onDelete={()=>{}}/>
          <div style={{height:'230px'}}/>
        </div>;
        flushSync(()=>host.render(inDialog?<Modal title="History" onClose={()=>window.menuCloseCount++}>{trigger}</Modal>:trigger));
        const scroller=document.querySelector('#scroller');
        scroller.scrollTop=scroll;
        scroller.querySelector('.conversation-menu-trigger').focus({preventScroll:true});
      };
    `},
    plugins:[{name:'read-conversation-menu',setup(builder){
      builder.onLoad({filter:/ConversationMenu\.tsx$/},()=>({contents:fs.readFileSync(menuSource,'utf8'),loader:'tsx'}));
      builder.onLoad({filter:/conversation-menu\.css$/},()=>({
        contents:fs.readFileSync(new URL('conversation-menu.css',menuSource),'utf8'),loader:'css'
      }));
    }}]
  });
  const contents=extension=>bundle.outputFiles.find(file=>file.path.endsWith(extension)).text;
  await page.setContent(`<style>${contents('.css')}</style><style>
    body { margin: 16px; } .modal { width: 370px; padding: 8px; border: 2px solid; }
    .conversation-popover { width: 170px; } .conversation-menu-trigger { width: 32px; height: 28px; }
  </style><div id="root"></div><div id="unrelated" style="height:24px;overflow:auto"><div style="height:100px"></div></div>`);
  await page.addScriptTag({content:contents('.js')});
  const view=()=>page.evaluate(()=>{
    const menu=document.querySelector('.conversation-popover'),trigger=document.querySelector('.conversation-menu-trigger');
    const items=[...(menu?.querySelectorAll('[role="menuitem"]:enabled')??[])];
    return {parent:menu?.parentElement===document.querySelector('.modal')?'dialog':menu?.parentElement===document.body?'body':null,
      activeIndex:items.indexOf(document.activeElement),items:items.length,closed:window.menuCloseCount,
      expanded:trigger.getAttribute('aria-expanded'),triggerFocused:trigger===document.activeElement,
      scroll:document.querySelector('#scroller').scrollTop};
  });
  await checkGenerated(async ({integer,pick,index})=>{
    const group=pick([true,false]),key=pick(['ArrowUp','ArrowDown']),scroll=integer(6,47);
    const name=pick(['Saved conversation','材料会话','Analysis history'])+' '+index;
    for(const inDialog of [true,false]){
      await page.evaluate(input=>window.renderMenu(input),{inDialog,group,index,name,scroll});
      // Drain the browser's real scroll notification from establishing the fixture offset.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.keyboard.press(key);
      const opened=await view();
      assert.equal(opened.parent,inDialog?'dialog':'body');
      assert.equal(opened.activeIndex,key==='ArrowDown'?0:opened.items-1);
      assert.equal(opened.expanded,'true');
      assert.equal(opened.scroll,scroll);
      await page.evaluate(()=>{
        const other=document.querySelector('#unrelated');
        other.scrollTop=other.scrollTop?0:12;
        other.dispatchEvent(new Event('scroll'));
        document.querySelector('#scroller').dispatchEvent(new Event('scroll'));
      });
      assert.equal((await view()).expanded,'true');
      await page.keyboard.press('Escape');
      const closed=await view();
      assert.deepEqual([closed.closed,closed.expanded,closed.triggerFocused,closed.scroll],[0,'false',true,scroll]);
    }
  });
}));

test('fcf946be: a late new-conversation receipt cannot steal focus after keyboard navigation',()=>{
  const path=new URL('../../frontend/app/App.tsx',import.meta.url);
  const ast=ts.createSourceFile('App.tsx',fs.readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let effect;
  function visit(node){
    if(ts.isCallExpression(node)&&node.expression.getText(ast)==='useEffect'&&node.arguments[1]?.getText(ast)==='[sessionSelection?.nonce]'&&
       node.arguments[0].getText(ast).includes('.agent-panel .composer textarea'))effect=node.arguments[0].getText(ast);
    ts.forEachChild(node,visit);
  }
  visit(ast);
  assert(effect,'The composer focus effect must be reachable in the real App source');
  const names=['document','requestAnimationFrame','cancelAnimationFrame','sessionSelection','conversationSelectionSeq','composerFocusRequest','inputSequence'];
  const compiled=ts.transpileModule('const effect = '+effect,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const run=new Function(...names,compiled+'return effect();');
  return checkGenerated(({integer,pick,index})=>{
    const selection=integer(1,900),input=integer(1,900),layout={id:pick(['chat','workflow','terminal'])+'-'+index};
    const cases=[
      {active:layout,input:input+1,selection,originConnected:true,expected:layout},
      {active:layout,input:input+1,selection,originConnected:false,expected:layout},
      {active:'origin',input,selection:selection+1,originConnected:true,expected:'origin'},
      {active:'origin',input,selection,originConnected:true,expected:'composer'},
      {active:'body',input,selection,originConnected:false,expected:'composer'},
      {active:layout,input,selection,originConnected:false,expected:'composer'}
    ];
    for(const fixture of cases){
      const frames=[],origin={isConnected:fixture.originConnected},body={};
      const doc={body,activeElement:fixture.active==='origin'?origin:fixture.active==='body'?body:fixture.active,
        querySelector:selector=>{assert.equal(selector,'.agent-panel .composer textarea');return composer;}};
      const composer={focus:()=>{doc.activeElement=composer;}};
      const request={current:{origin,selection,input}};
      run(doc,callback=>frames.push(callback),()=>{}, {new:true,nonce:'receipt-'+index},
        {current:fixture.selection},request,{current:fixture.input});
      assert.equal(frames.length,1);
      frames[0]();
      assert.equal(doc.activeElement,fixture.expected==='origin'?origin:fixture.expected==='composer'?composer:fixture.expected,
        'Focus after the authoritative new-conversation receipt');
    }
  });
});

test('4a8b1e3f: long project summary labels ellipsize within the sidebar while keeping the original text',browserOptions,()=>withPage(async page=>{
    await page.setContent(`<style>${css}</style><div class="workspace-shell"><div class="conversation-sidebar" id="sidebar">
      <details class="conversation-project" open><summary><svg width="16" height="16"></svg><span id="title"></span><button type="button">⋯</button></summary></details>
    </div></div>`);
    await checkGenerated(async ({integer,pick,index})=>{
      const width=integer(135,315),fontSize=integer(14,26);
      const title=`${index} ${pick(['Alloy development group ','科学模拟工作区名称 ','Mixed 材料 simulation ']).repeat(integer(9,28))} end`;
      const layout=await page.evaluate(({width,fontSize,title})=>{
        const sidebar=document.querySelector('#sidebar'),label=document.querySelector('#title');
        sidebar.style.width=`${width}px`;label.style.fontSize=`${fontSize}px`;label.textContent=title;
        const style=getComputedStyle(label),box=label.getBoundingClientRect(),summary=label.parentElement.getBoundingClientRect();
        return {text:label.textContent,overflow:style.textOverflow,wrap:style.whiteSpace,scroll:label.scrollWidth,
          width:label.clientWidth,inside:box.left>=summary.left&&box.right<=summary.right};
      },{width,fontSize,title});
      assert.equal(layout.text,title);assert.equal(layout.overflow,'ellipsis');assert.equal(layout.wrap,'nowrap');
      assert(layout.scroll>layout.width);assert(layout.inside);
    });
}));

test('52ea41a0: structure cards grow around the real wrapped legend and retain their reset control',browserOptions,()=>withPage(async page=>{
  const styles=['../../frontend/features/assets/assets-layout.css','../../frontend/ui/heavy/visualization.css']
    .map(file=>fs.readFileSync(new URL(file,import.meta.url),'utf8'));
  await page.setContent(`<style id="production"></style><style>
    :root{--space-3:6px;--space-4:8px;--space-5:10px;--space-6:12px;--line:#ccc;--font-body:16px}
    .structure-card{font-family:Arial,sans-serif}
  </style><div class="structure-card"><div class="structure-wrap"><div class="structure" role="img"></div>
    <div class="structure-toolbar"><div class="structure-legend"></div><button class="button">Reset view</button></div></div></div>`);
  await checkGenerated(async ({integer,pick})=>{
    const width=integer(170,260),fontSize=integer(15,21),length=integer(18,35);
    const symbols=Array.from({length},()=>pick(['Carbon','Tungsten','Oxygen','Hydrogen','Silicon','Aluminum']));
    const layouts=await page.evaluate(({width,fontSize,symbols,styles})=>{
      const card=document.querySelector('.structure-card'),legend=document.querySelector('.structure-legend');
      const canvas=document.querySelector('.structure'),reset=document.querySelector('button');
      const style=document.querySelector('#production');
      card.style.width=`${width}px`;legend.style.fontSize=`${fontSize}px`;
      legend.replaceChildren(...symbols.map(symbol=>{
        const label=document.createElement('span');label.append(document.createElement('i'),symbol);return label;
      }));
      return [styles,[...styles].reverse()].map(order=>{
        style.textContent=order.join('\n');
        const boundary=card.getBoundingClientRect(),control=reset.getBoundingClientRect(),image=canvas.getBoundingClientRect();
        return {height:image.height,stacked:control.top>=image.bottom,inside:control.bottom<=boundary.bottom&&control.right<=boundary.right,
          labels:[...legend.children].map(node=>node.textContent),cardBottom:boundary.bottom,controlBottom:control.bottom};
      });
    },{width,fontSize,symbols,styles});
    for(const layout of layouts){
      assert.deepEqual(layout.labels,symbols);
      assert(layout.height>=290);assert(layout.stacked);
      assert(layout.inside,`Reset control at ${layout.controlBottom} extends beyond card at ${layout.cardBottom}`);
    }
  });
}));


test('sidebar badges distinguish equal resource labels by the shortest unique workspace path and expose full titles',browserOptions,()=>withPage(async page=>{
  const root=fileURLToPath(new URL('../..',import.meta.url));
  const bundle=await build({absWorkingDir:root,bundle:true,format:'iife',jsx:'automatic',write:false,outfile:'badges.js',
    define:{'process.env.NODE_ENV':JSON.stringify('production')},stdin:{loader:'tsx',resolveDir:root,contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import ConversationResourceStatus from './frontend/features/conversations/ConversationResourceStatus';
      const root=createRoot(document.querySelector('#root'));
      window.renderBadges=badges=>flushSync(()=>root.render(<ConversationResourceStatus activity={{badges,replying:false}}/>));
    `}});
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.js')).text});
  const badge={badgeKey:'workspace:first',profileId:'profile',label:'cluster',color:1,status:'idle',workspaceRoot:'/first/projects'};
  const peer={...badge,badgeKey:'workspace:second',workspaceRoot:'/second/projects',color:2,status:'offline'};
  const draw=items=>page.evaluate(items=>window.renderBadges(items),items);
  const tags=page.locator('.conversation-resource-badge');
  await draw([badge,peer]);
  assert.deepEqual(await tags.allTextContents(),['cluster · first/projects','cluster · second/projects']);
  assert((await tags.nth(0).getAttribute('title')).includes('/first/projects'));
  assert((await tags.nth(1).getAttribute('aria-label')).includes('/second/projects'));
  await draw([badge]);assert.deepEqual(await tags.allTextContents(),['cluster']);
}));
