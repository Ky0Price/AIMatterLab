import fs from 'node:fs';
import path from 'node:path';

export function readWorkerCompatibility(resources) {
  const worker = fs.readFileSync(path.join(resources, 'app.asar.unpacked/worker/pyproject.toml'), 'utf8');
  const version = /^version\s*=\s*"([\d.]+)"/m.exec(worker)?.[1];
  if (!version) throw Error('Missing bundled worker version');
  const guide = path.join(resources, 'studio-skills/studio-compute-workflow/references/job-service-connection.md');
  const paragraphs = fs.readFileSync(guide, 'utf8').replaceAll('\r\n', '\n').split('\n\n');
  const heading = paragraphs.indexOf(`## Worker ${version} compatibility`);
  if (heading === -1) return null;
  const zh = paragraphs[heading + 1];
  const en = paragraphs[heading + 2];
  for (const text of [zh, en]) {
    if (!text || text.length > 768 || /^[#>]/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) {
      throw Error(`Missing or invalid Worker ${version} compatibility notice`);
    }
  }
  return {zh, en};
}

export function installerNoticeSource(notice) {
  if (!notice) return '';
  const quote = value => '"' + value.replaceAll('$', () => '$$').replaceAll('"', '$\\"') + '"';
  return [
    '!define STUDIO_WORKER_COMPATIBILITY_NOTICE',
    'LangString WorkerCompatibility 2052 ' + quote(notice.zh),
    'LangString WorkerCompatibility 1033 ' + quote(notice.en),
    '',
  ].join('\n');
}
