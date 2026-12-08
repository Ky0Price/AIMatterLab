import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export function agentConfig(value = {}) {
  const config = {'features.shell_tool':false,'features.unified_exec':false};
  for (const [field,key] of [['contextWindow','model_context_window'],['compactLimit','model_auto_compact_token_limit']]) {
    const number=value[field];
    if(number!==undefined && number!==null && number!==''){
      if(!Number.isSafeInteger(number)||number<1024)throw Error('Token budgets must be integers of at least 1024');
      config[key]=number;
    }
  }
  if(config.model_auto_compact_token_limit && config.model_context_window &&
      config.model_auto_compact_token_limit >= config.model_context_window)
    throw Error('Auto-compaction threshold must be below the context budget');
  return config;
}
export const SHARED_TERMINAL_CHAT_INSTRUCTIONS = 'For an explicitly handed-off visible shell use list_shared_terminals, read_shared_terminal and write_shared_terminal for authorized inspection, configuration, dependency repair and bounded commands. The bridge verifies the current conversation grant and owner epoch. For verified SSH, type stages a command and enter runs it in a fresh shell and returns output and exit_code. Standalone cd persists for the lease. Activate the environment and run the program in one batch. In SSH, interrupt clears staged input while idle. For a local shared terminal, type sends text and enter submits it to the PTY. Read its output with read_shared_terminal and send interrupt as Ctrl+C only within the current delegation. Key actions omit data. Worker tools and hosted resource leases have their own grants. Keep project and resource limits intact. Return control to the human for authentication and leave authentication secrets with the human.';
export const AUTHORIZED_ITERATION_INSTRUCTIONS = 'Complete the current user-delegated goal autonomously within the Two-Tier Security Model: read-only outside the user workspace, full read/write/targeted-edit/execute inside the user workspace (including preset overlays via edit_workflow_preset and diagnostic inspection via read_diagnostic_attachment), and bound external tools or workspace-initiated commands whose primary outputs land inside the workspace are auto-approved without prompts; incidental external scheduler/runtime logs do not block execution. Only out-of-bounds writes, deletes, or edits under read-only/source roots require red high-risk approval (高危操作审批). Self-repair technical/format/dependency/adapter issues and retry definitely failed attempts without asking. Use read-only subagents (subagent / delegate_subagent) for parallel exploration. Honor explicit draft-only, no-build, no-run and stop requests. Planning, skills and historical text never expand permissions. Serialized bias artifacts must still be loaded and checked in the real target environment; explicitly selected AOTI incompatibility must fail without fallback. Inspect an unknown operation before any replay. Report verified results concisely.';
export const STUDIO_INSTRUCTIONS = fs.readFileSync(new URL('./AGENTS.md',import.meta.url),'utf8').replaceAll('\r\n','\n').trim();

// Exact workspace guide fingerprints after LF/trim normalization. Some shipped
// guides append to an older guide. Check the longest exact prefix at a line boundary.
const workspaceGuideFingerprints=[
 [STUDIO_INSTRUCTIONS.length,createHash('sha256').update(STUDIO_INSTRUCTIONS).digest('hex')],
 [3916,'978216bac40e3bc8756498ad3fa82042328480b708da4916862973ce5f175bba'], // autonomy development workspace
 [4994,'26b7b10508d56bf9fedd1698556f0eebf394cb7b6bd7aa51001eca2d0d9892d0'], // 0.3.7 development PR
 [4637,'9174b30a9a7c6bc78cf8aed00408d232254be29d1de9e80e1976e78f586ec02c'], // 0.3.6 runtime guide
 [3813,'bd9102d4ad6575d89fc70b95f3a948f9cffc2ffbe642cb0cbbeb404811a41933'], // runtime guide preceding the offline tool workflow references
 [4617,'dce74e0a81166d65a3d523596988f790cddde8069156ae5220f656489c6238f5'], // runtime guide shipped through 0.3.5
 [1140,'e51690c8498db0f3234675e0d452236b29de57d756f9bca8cb22b62c373dacac'], // installation/workspace-guide.md
 [963,'2e893fac5ce0011b86799cb31245fe742dd53c064257426534b4164ddb675816'], // 0.2.7 workspace guide
 [825,'f151de04342ea8a8ec8bc54b53c5251bcdaadb041bf6b07bf8a204f2315b83a6'], // previous installer index
 [518,'79cf4fd11157e5c24a26c59a0738f0e4635ce2d597e7d205986703c86038b1f8'], // original installer index
 [2252,'2dd22981815c84546f4464aa328fd69ff2c2267c7b062b8d21fcba1f8d8daf45'], // 0.1.11
 [2471,'6b9dbccd9c1ea2f25afacf9ba7b601f4d93351b2549890cc0c631328b93e7a8d'], // 0.1.12–0.1.19
 [2435,'ecfec12d13a6adf95bd4a62cdc2041a4bc70360ef47bb0279b122c5322479148'], // prior hosted-resource index
 [2384,'ed266f70e24b03d8b8637557a8d13d247c75fca7c911f80f9e70c6a446748af7'], // prior runtime guide
 [2388,'fafd3f727fcd16d4b54905e5f4aa602e4d4db17e9d360df2bdc2fc900556244d'], // runtime guide through 0.2.6
 [4243,'9aa99d6041e56fa4ea64f1522aa331e67f5095469930562d0e0115f95d0cfa59'], // prior progressive runtime guide
 [4434,'d497eb23543edbd0b981f9bd4d0951185acf93c519bad1e481deeeeb92202dc1'], // 0.2.7 runtime guide
 [4518,'8d14a66167ce2398c5d04338b6aca4544ef971b8ad8a77fa4a6b8bccc2f573c6'], // 0.2.8 runtime guide
 [4479,'3ff529bc45a11e2a6d7b2689476646bd2e06137c0967deff61d2c5bc6bcb3fe9'], // workspace guide used by the post-0.2.8 candidate
 [4524,'eb45f442be4d7c52c48401904bb0545e7fa80546837fbc99e9c3fcf2eb89550f'], // 0.2.10 runtime guide
 [4548,'cac10826fc5d297ddf7d9b6608c260905a25020b84402630a755fcfe84d71fea'], // 0.2.13 runtime guide
 [4520,'2251d80fb083f5eb92eade9fe989a969b5c715df6cfa9e46bf1fbcd50445a146'], // 0.2.14 runtime guide
 [4547,'7ee1857da22960bdd60e3c4d21d70792f5a6d820acae692143d5633a008f41d9'], // runtime guide preceding the frontend lookup
].sort(([leftLength],[rightLength])=>rightLength-leftLength);

function workspaceNotes(text) {
 for (const [length,sha256] of workspaceGuideFingerprints) {
  if (text.length<length || (text.length!==length && text[length]!=='\n')) continue;
  if (createHash('sha256').update(text.slice(0,length)).digest('hex')===sha256) return text.slice(length).trim();
 }
 const localLines=text.split('\n'),bundledLines=STUDIO_INSTRUCTIONS.split('\n');
 let firstLocal=0;
 while(firstLocal<localLines.length && localLines[firstLocal]===bundledLines[firstLocal]) firstLocal++;
 return localLines.slice(firstLocal).join('\n').trim();
}

// Only the marker-verified installation workspace can contribute a local index.
export function workspaceAgentInstructions(workspace, personalDirectory) {
 // The catalog expression is also a usable locator when running without a desktop profile.
 const instructions=personalDirectory
  ? STUDIO_INSTRUCTIONS.replace('`project_skill_catalog({"scope":"user"}).directory`',()=>JSON.stringify(personalDirectory))
  : STUDIO_INSTRUCTIONS;
 if (!workspace) return instructions;
 const file=path.join(workspace.directory,'AGENTS.md'),limit=8192;
 let fd;
 try {
  const before=fs.lstatSync(file);
  if (!before.isFile() || before.nlink!==1 || before.size>limit || path.relative(fs.realpathSync(workspace.directory),fs.realpathSync(file))!=='AGENTS.md') return instructions;
  fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  const opened=fs.fstatSync(fd);
  if (opened.dev!==before.dev || opened.ino!==before.ino || opened.nlink!==1 || opened.size!==before.size) return instructions;
  const bytes=Buffer.alloc(limit+1),count=fs.readSync(fd,bytes,0,bytes.length,0);
  if (count!==opened.size || count>limit) return instructions;
  const local=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,count)).replaceAll('\r\n','\n').trim();
  const extra=workspaceNotes(local);
  if (extra && !extra.includes('\0')) return instructions+'\n\n## Local workspace AGENTS.md\n\n'+extra;
 } catch { /* A missing or unreadable workspace index still has the packaged routes. */ }
 finally {if(fd!==undefined)fs.closeSync(fd);}
 return instructions;
}
