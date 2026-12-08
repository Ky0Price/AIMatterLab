import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PRODUCT,PRODUCT_NAME,PRODUCT_SLUG} from '../../contracts/product.mjs';
const root=new URL('../../',import.meta.url);
const read=file=>fs.readFileSync(new URL(file,root),'utf8');
test('public package and installation identity use the canonical brand while app identity stays compatible',()=>{
 const pkg=JSON.parse(read('package.json')),installation=JSON.parse(read('installation/manifest.json'));
 assert.equal(PRODUCT_NAME,'AIMatterLab');assert.equal(PRODUCT_SLUG,'aimatterlab');
 assert.equal(pkg.name,PRODUCT_SLUG);assert.equal(pkg.productName,PRODUCT_NAME);assert.equal(pkg.build.productName,PRODUCT_NAME);assert.equal(pkg.author,PRODUCT_NAME);
 assert.equal(pkg.build.appId,'science.gpusampling.studio');assert.equal(installation.product,PRODUCT_NAME);
 for(const target of [pkg.build.win,pkg.build.nsis])assert.ok(target.artifactName.startsWith(PRODUCT_NAME+'-'));
 assert.match(read('index.html'),new RegExp('<title>'+PRODUCT_NAME+'</title>'));
 for(const file of ['desktop/main.mjs','frontend/app/App.tsx','frontend/features/settings/SettingsPage.tsx','frontend/features/conversations/ChatMessage.tsx'])assert.match(read(file),/contracts\/product\.(?:json|mjs)/);
});
test('both one-prompt installation entry points identify the same release source as the manifest',()=>{
 const manifest=JSON.parse(read('installation/manifest.json'));
 assert.equal(manifest.repository_url,'https://github.com/tensor4627/AIMatterLab.git');
 const version=JSON.parse(read('package.json')).version;
 assert.equal(manifest.version,version);
 assert.equal(manifest.release_revision,'v'+version);
 assert.equal(manifest.source_ref,'refs/tags/'+manifest.release_revision);
 for(const file of [manifest.entry,'docs/one-prompt-install.md']){
  const instructions=read(file);
  for(const value of [manifest.repository_url,manifest.source_ref,version]){
   assert.ok(instructions.includes(value),file+' must identify '+value);
  }
 }
 assert.ok(read(manifest.entry).includes("git rev-parse --verify '"+manifest.source_ref+"^{commit}'"));
 assert.ok(read('README.md').includes('(docs/one-prompt-install.md)'));
});

// Scope legacy aliases to a product-label slot, never arbitrary scientific/provenance prose.
const retiredProductLabel=value=>['GPU Sampling Studio','GPU-Sampling-Studio','Studio'].includes(value.trim());
test('actual renderer product-label slots use the canonical name without scanning unrelated prose',()=>{
 const app=read('frontend/app/App.tsx');
 const brand=app.match(/<div className="brand">([\s\S]*?)<\/div>/)?.[1];
 const sidebar=app.match(/<div className="sidebar-title">([\s\S]*?)<\/div>/)?.[1];
 assert.match(brand||'',/<strong>\{product\.name\}\{window\.studio\?\.sourceDev \? ' \[DEV\]' : ''\}<\/strong>/);
 assert.match(sidebar||'',/newConversationEntry\(false\)/);
 assert.doesNotMatch(sidebar||'',/quick-search|搜索与命令/);
 assert.match(read('frontend/features/settings/SettingsPage.tsx'),/data-testid="settings-search-commands"/);
 assert.match(read('frontend/features/settings/SettingsPage.tsx'),/className="settings-type-body">\{product\.name\}/);
 assert.match(read('frontend/features/conversations/ChatMessage.tsx'),/className="message-role">\{tr\(m.role==='user'\?'你':m.role==='service'\?'服务通知':m.role==='plan'\?'本轮计划':product\.name\)\}/);
 assert.equal(retiredProductLabel(PRODUCT_NAME),false);
 assert.equal(PRODUCT.legacyPackageName,'gpu-sampling-studio');
 assert.match(read('desktop/main.mjs'),/app\.setPath\('userData',profile\)/);
 assert.match(read('desktop/platform/studio-profile.mjs'),/\.config/);
});
test('legacy product-label detection permits scientific names, IDEs and product lineage explanations',()=>{
 for(const label of ['GPU Sampling Studio','GPU-Sampling-Studio','Studio'])assert.equal(retiredProductLabel(label),true);
 for(const text of ['GPU Sampling','GPU-Sampling enhanced sampling','Visual Studio','ModelStudio','AIMatterLab','Previously named GPU Sampling Studio; historical evidence is preserved.'])assert.equal(retiredProductLabel(text),false,text);
});
