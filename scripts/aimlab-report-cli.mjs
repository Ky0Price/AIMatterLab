import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function runAimlabReport({entry,scope,errorPrefix,usage,reportFor,allowPendingOption=false,indent}) {
  if (!process.argv[1] || entry !== pathToFileURL(path.resolve(process.argv[1])).href) return;
  const fail = message => { throw Error(errorPrefix + ': ' + message); };
  try {
    const argv = process.argv.slice(2), repos = [];
    let out = null, help = false, allowPending = false;
    for (let index = 0; index < argv.length; index += 1) {
      const argument = argv[index];
      if (argument === '--repo' || argument === '--out') {
        const value = argv[++index];
        if (!value) fail(argument + ' requires a value');
        if (argument === '--repo') repos.push(value);
        else out = value;
      } else if (argument === '--help' || argument === '-h') {
        help = true;
      } else if (allowPendingOption && argument === '--allow-pending') {
        allowPending = true;
      } else {
        fail('unknown argument ' + argument);
      }
    }
    if (help) {
      process.stdout.write(usage + '\n');
      process.exitCode = 0;
      return;
    }
    if (!repos.length) fail('at least one --repo is required');
    const {report, summary = report} = reportFor({repos, allowPending});
    if (out) {
      if (!path.isAbsolute(out)) fail('--out must be an absolute path');
      if (fs.existsSync(out)) fail('--out already exists; choose a new report path');
      const parent = path.dirname(out);
      if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) fail('--out parent directory does not exist');
      fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
    }
    process.stdout.write(JSON.stringify(summary, null, indent) + '\n');
    process.exitCode = report.status === 'passed' ? 0 : 1;
  } catch (error) {
    process.stderr.write(JSON.stringify({status: 'failed', scope, error: String(error.message || error)}) + '\n');
    process.exitCode = 1;
  }
}
