#!/usr/bin/env node
/** Read-only conformance check between AimLab production declarations and built-in AIMatterLab engine contracts. */
import fs from 'node:fs';
import path from 'node:path';
import {inspectAimlabSource} from '../backend/main/tools/aimlab-source.mjs';
import {checkAimlabAdapterConformance, summarizeConformance} from '../backend/main/tools/aimlab-conformance.mjs';
import {runAimlabReport} from './aimlab-report-cli.mjs';

const scope = 'aimlab_adapter_conformance';
function reportFor({repos, allowPending}) {
  const repositoryRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const engineContracts = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'contracts', 'tools', 'engine-contracts.json'), 'utf8'));
  const declarations = [];
  const sourceErrors = [];
  for (const repository of repos) {
    try {
      const report = inspectAimlabSource({repo_root: repository});
      for (const fn of report.manifest.functions) {
        declarations.push({tool_id: report.id, source_repo_root: report.source_repo_root, source_commit: report.source_commit, function: {...fn, source_entrypoint: fn.entrypoint}});
      }
    } catch (error) {
      sourceErrors.push({repo_root: path.resolve(repository), error: String(error.message || error)});
    }
  }
  const results = declarations.map(declaration => checkAimlabAdapterConformance({declaration, engineContracts}));
  const summary = summarizeConformance(results);
  const pending = results.filter(item => item.status === 'pending_adapter').map(item => item.tool_id + ':' + item.engine);
  const failed = results.filter(item => item.status === 'failed').map(item => item.tool_id + ':' + item.engine);
  const status = sourceErrors.length || failed.length || (pending.length && !allowPending) ? 'failed' : 'passed';
  const report = {
    schema_version: 1,
    scope,
    status,
    declaration_count: declarations.length,
    source_count: repos.length,
    allow_pending: allowPending,
    summary,
    failed,
    pending_adapter: pending,
    results,
    source_errors: sourceErrors,
    installation: {status: 'not_run'},
    tests: {status: 'not_run'},
    release: {status: 'not_run'},
    checked_at: new Date().toISOString()
  };
  return {report, summary: {status, declaration_count: declarations.length, summary, failed, pending_adapter: pending, source_errors: sourceErrors}};
}

runAimlabReport({entry: import.meta.url, scope, errorPrefix: 'aimlab_conformance', allowPendingOption: true, reportFor,
  usage: 'Usage: node scripts/check-aimlab-adapter-conformance.mjs --repo <tool-repository> [--repo <tool-repository> ...] [--allow-pending] [--out <new-report.json>]'});
