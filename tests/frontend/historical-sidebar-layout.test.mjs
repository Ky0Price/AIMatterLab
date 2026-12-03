import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const css=fs.readFileSync(new URL('../../frontend/app/layout.css',import.meta.url),'utf8');
const edge=process.platform==='win32'&&['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].some(file=>fs.existsSync(file));
const channel=process.env.STUDIO_BROWSER_CHANNEL??(edge?'msedge':null);

test('4a8b1e3f: long project summary labels ellipsize within the sidebar while keeping the original text',{
  skip:channel?false:'A headless Chromium-compatible browser is required',timeout:30_000,
},async ()=>{
  const {chromium}=process.env.STUDIO_PLAYWRIGHT_MODULE
    ?await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href):await import('playwright');
  const browser=await chromium.launch({channel,headless:true});
  try{
    const page=await browser.newPage();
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
  }finally{await browser.close();}
});
