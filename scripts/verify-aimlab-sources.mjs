#!/usr/bin/env node
/** Read-only verification of several external AimLab tool sources at their current committed declarations. */
import path from 'node:path';
import {inspectAimlabSource} from '../backend/main/tools/aimlab-source.mjs';
import {runAimlabReport} from './aimlab-report-cli.mjs';

const scope = 'aimlab_tools_sources';
function reportFor({repos}) {
  const sources = [];
  for (const repository of repos) {
    try {
      sources.push(inspectAimlabSource({repo_root: repository}));
    } catch (error) {
      sources.push({status: 'failed', scope: 'aimlab_tools_declaration', repo_root: path.resolve(repository), error: String(error.message || error)});
    }
  }
  const failed = sources.filter(item => item.status !== 'passed').length;
  return {report: {
    schema_version: 1,
    scope,
    status: failed ? 'failed' : 'passed',
    source_count: sources.length,
    failed_count: failed,
    sources,
    installation: {status: 'not_run'},
    tests: {status: 'not_run'},
    release: {status: 'not_run'},
    checked_at: new Date().toISOString()
  }};
}

runAimlabReport({entry: import.meta.url, scope, errorPrefix: 'aimlab_sources', indent: 2, reportFor,
  usage: 'Usage: node scripts/verify-aimlab-sources.mjs --repo <tool-repository> [--repo <tool-repository> ...] [--out <new-report.json>]'});
