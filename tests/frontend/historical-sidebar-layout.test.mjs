import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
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
