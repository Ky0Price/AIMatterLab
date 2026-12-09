import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// Measure the product's actual first-turn attachment builder independently of the coding experiment.
const root = process.argv[2] ? pathToFileURL(path.resolve(process.argv[2]) + path.sep) : new URL('../../', import.meta.url);
const {STUDIO_INSTRUCTIONS} = await import(new URL('agent/context/agent-settings.mjs', root));
const {ScientificSkills} = await import(new URL('agent/skills/scientific-skills.mjs', root));
const map = JSON.parse(fs.readFileSync(new URL('agent/skills/scientific-skill-map.json', root), 'utf8'));
const service = new ScientificSkills({
  map, bundledRoot: fileURLToPath(new URL('agent/builtin-skills/', root)),
  sources: () => [], settings: () => ({}),
});
const messages = [
  '你好', '查一下 HotHam', '从 Materials Project 导入 mp-30', '用 ASE 生成一个铜晶胞',
  '在 GPUMD 中做一次分子动力学', '用 pyGAS 做 OPES 重加权',
];
const observations = [];
for (const [index, text] of messages.entries()) {
  const entry = await service.context.prepare('measure-' + index, 'codex', {text});
  observations.push({
    text, status: entry.status, routes: entry.routes,
    contextBytes: Buffer.byteLength(entry.text),
    deliveredFiles: entry.attachments.map(({name, bytes}) => ({name, bytes})),
  });
}
console.log(JSON.stringify({runtimeRootBytes: Buffer.byteLength(STUDIO_INSTRUCTIONS), observations}, null, 2));
