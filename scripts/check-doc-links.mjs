import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const root=process.cwd();
// Include new local docs before staging; ignored runtime evidence stays excluded.
const files=[...new Set(execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z','--','*.md'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean))].filter(file=>fs.existsSync(path.join(root,file))).sort();
const broken=[];
const pattern=/\]\((?:<([^>\n]+)>|([^\s()]+))(?:\s+"[^"\n]*")?\)/g;
const ownerGuides=new Set(['AGENTS.md','README.md','INSTALL_AGENT.md','docs/architecture.md',
 'docs/contracts.md','docs/development/README.md','docs/software-specification.md','developer/README.md']);
for(const file of files){
 let text=fs.readFileSync(path.join(root,file),'utf8');
 // Ignore markdown examples inside fenced blocks and inline code spans.
 text=text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[\t ]*\r?$/gm,'').replace(/`[^`\n]*`/g,'');
 const sourceLinks=ownerGuides.has(file)||file.endsWith('/AGENTS.md')||/(?:^|\/)(?:skills|builtin-skills)\//.test(file);
 for(const match of text.matchAll(pattern)){
  const raw=match[1]??match[2];
  if(/^(?:[a-z][a-z\d+.-]*:|[#/?])/i.test(raw))continue;
  let target;
  try{target=decodeURIComponent(raw.split(/[?#]/,1)[0]);}
  catch{broken.push({file,target:raw});continue;}
  if(!sourceLinks&&!target.endsWith('.md'))continue;
  const resolved=path.resolve(root,path.dirname(file),target);
  if(!fs.existsSync(resolved))broken.push({file,target});
 }
}
if(broken.length){
 console.error('Broken local document links: '+broken.length);
 for(const item of broken)console.error(item.file+' -> '+item.target);
 process.exit(1);
}
console.log('DOC_LINKS_OK files='+files.length);
