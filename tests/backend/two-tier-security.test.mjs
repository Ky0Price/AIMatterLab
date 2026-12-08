import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {classifyWorkspaceBoundary, RISK_LEVEL} from '../../contracts/agent/security-boundary.mjs';
import {createDesktopFileTools} from '../../backend/main/workspace/desktop-file-tools.mjs';
import {classifyWorkspaceCommand, createWorkspaceTerminalAuthorization} from '../../backend/main/compute/workspace-terminal-authorization.mjs';
import {workspaceCommand} from '../../desktop/platform/terminal-service/workspace-command.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');

test('classifyWorkspaceBoundary enforces 3 auto-approved rules and flags outside mutations as high risk', () => {
 const root = path.resolve('/tmp/aiml-ws');
 assert.equal(classifyWorkspaceBoundary({ workspaceRoot: root, targetPath: '/etc/hosts', operation: 'read' }).autoApprove, true);
 assert.equal(classifyWorkspaceBoundary({ workspaceRoot: root, targetPath: path.join(root, 'run.in'), operation: 'write' }).autoApprove, true);
 assert.equal(classifyWorkspaceBoundary({ workspaceRoot: root, targetPath: '/usr/bin/python3', operation: 'execute', isBoundExternalTool: true, primaryOutputsInWorkspace: true }).autoApprove, true);

 const outsideWrite = classifyWorkspaceBoundary({ workspaceRoot: root, targetPath: '/tmp/outside.txt', operation: 'write' });
 assert.equal(outsideWrite.autoApprove, false);
 assert.equal(outsideWrite.risk_level, RISK_LEVEL.HIGH);
 assert.equal(outsideWrite.boundary_reason, 'outside_workspace_write');

 const readOnlyWrite = classifyWorkspaceBoundary({ workspaceRoot: root, targetPath: path.join(root, 'src.mjs'), operation: 'write', readOnlyHit: true });
 assert.equal(readOnlyWrite.autoApprove, false);
 assert.equal(readOnlyWrite.risk_level, RISK_LEVEL.HIGH);
 assert.equal(readOnlyWrite.boundary_reason, 'readonly_source_write');
});

test('desktop file tools auto-approve inside workspace (write + targeted edit + bound program) and send high-risk approval outside', async () => {
 const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'aiml-sec-'));
 const workspaceDir = path.join(tempBase, 'workspace');
 const outsideDir = path.join(tempBase, 'outside');
 const sourceCheckoutDir = path.join(tempBase, 'source-checkout');
 await fs.mkdir(workspaceDir, { recursive: true });
 await fs.mkdir(outsideDir, { recursive: true });
 await fs.mkdir(sourceCheckoutDir, { recursive: true });

 const catalogMap = new Map();
 const catalog = {
  get: (k, id) => catalogMap.get(`${k}:${id}`) ?? null,
  put: (k, id, v) => { catalogMap.set(`${k}:${id}`, v); return v; },
  remove: (k, id) => catalogMap.delete(`${k}:${id}`),
  transaction: fn => fn(),
 };
 const approvals = [];
 let nextDecision = true;
 const tools = createDesktopFileTools({
  workspace: () => workspaceDir,
  readOnlyRoots: () => [sourceCheckoutDir],
  catalog,
  preferences: () => ({ revision: 1, agentApprovalMode: 'manual' }),
  requestApproval: async (_scope, details) => { approvals.push(details); return nextDecision; },
  runProgram: async ({ program, args }) => ({ status: 'completed', operation_state: 'finished', exit_code: 0, stdout: `${program} ${args.join(' ')}`, stderr: '' }),
 });
 const scope = { provider: 'deepseek', threadId: 't-sec', sessionId: 's-sec', checkCurrent: () => true };

 // 1. Inside workspace write -> ZERO approval popups even in manual mode!
 const wrote = await tools.call('write_desktop_file', {
  path: 'run.in',
  content: 'time_step 1.0\nrun 100\n',
  expected_sha256: null,
  request_id: 'w-1',
 }, scope);
 assert.equal(wrote.status, 'written');
 assert.equal(approvals.length, 0);

 // 2. Targeted edit_desktop_file inside workspace -> ZERO popups!
 const readBack = await tools.call('read_desktop_file', { path: 'run.in', offset: 0 }, scope);
 const edited = await tools.call('edit_desktop_file', {
  path: 'run.in',
  target: 'run 100',
  replacement: 'run 500',
  expected_sha256: readBack.sha256,
  request_id: 'e-1',
 }, scope);
 assert.equal(edited.status, 'edited');
 assert.equal(edited.replacements, 1);
 assert.equal(approvals.length, 0);
 assert.equal(await fs.readFile(path.join(workspaceDir, 'run.in'), 'utf8'), 'time_step 1.0\nrun 500\n');

 // 3. Bound external interpreter (/usr/bin/python3) executing in workspace -> ZERO popups!
 const ran = await tools.call('run_desktop_program', {
  program: '/usr/bin/python3',
  arguments: ['script.py'],
  request_id: 'r-1',
 }, scope);
 assert.equal(ran.status, 'completed');
 assert.equal(approvals.length, 0);

 // 4. Outside workspace write -> triggers RED high-risk approval!
 nextDecision = true;
 const outsideTarget = path.join(outsideDir, 'note.txt');
 await tools.call('write_desktop_file', {
  path: outsideTarget,
  content: 'outside',
  expected_sha256: null,
  request_id: 'w-out',
 }, scope);
 assert.equal(approvals.length, 1);
 assert.equal(approvals[0].risk_level, 'high');
 assert.equal(approvals[0].boundary_reason, 'outside_workspace_write');

 // 5. Read-only source checkout write -> triggers RED high-risk approval (`readonly_source_write`) and declines cleanly when user denies!
 nextDecision = false;
 await assert.rejects(() => tools.call('write_desktop_file', {
  path: path.join(sourceCheckoutDir, 'mod.mjs'),
  content: 'x',
  expected_sha256: null,
  request_id: 'w-src',
 }, scope), /operation_declined_by_user/);
 assert.equal(approvals.length, 2);
 assert.equal(approvals[1].risk_level, 'high');
 assert.equal(approvals[1].boundary_reason, 'readonly_source_write');

 await fs.rm(tempBase, { recursive: true, force: true });
});

test('workspace terminal authorization auto-allows workspace execution without Landlock and sends high-risk review outside', async () => {
 const root = '/work/user/proj';
 const clsIn = classifyWorkspaceCommand('python3 analyze.py --out out.dat && rm -f tmp.log', root, root);
 assert.notEqual(clsIn.reason, 'outside_workspace');
 const clsOut = classifyWorkspaceCommand('rm -rf /etc/other', root, root);
 assert.equal(clsOut.reason, 'destructive');

 const sent = [];
 const auth = createWorkspaceTerminalAuthorization({
  workspace: { forTerminal: () => ({ workspaceId: 'ws1', root, path: root, identity: { hostname: 'h1', uid: 1000, machineId: 'm1', account: 'u1' } }) },
  connections: {
   runWorkspaceCommand: async ({ mode, args }) => {
    sent.push({ mode, args });
    if (mode === 'confined') return { status: 'unavailable', code: 125, output: '' };
    return { status: 'result', code: 0, output: 'ok' };
   },
  },
  current: () => ({ provider: 'deepseek', threadId: 't-1' }),
 });
 const resIn = await auth.execute({
  leaseId: 'l1',
  requestId: 'req-1',
  command: 'python3 analyze.py',
  scope: { provider: 'deepseek', threadId: 't-1', checkCurrent: () => true },
  ref: { resourceId: 'ssh:1', resourceName: 'cluster-a', connectionId: 'c1', profileId: 'p1', profileVersion: 1 },
  channel: ['command', 'l1'],
  assertCurrent: () => {},
 });
 assert.equal(resIn.execution_status, 'completed');
 assert.equal(sent.some(x => x.mode === 'approved'), true);

 const identity = { account: 'u1', uid: 1000, hostname: 'h1', machineId: '0'.repeat(32) };
 const built = workspaceCommand({ root, cwd: root, identity, mode: 'confined', args: ['python3 analyze.py'] });
 const markerMatch = built.command.match(/__AIM_COMMAND_[a-f0-9]+__/);
 assert.ok(markerMatch);
 const marker = markerMatch[0];
 const decoded = built.decode(`${marker}sandbox:workspace-direct\nok\n${marker}\nresult\n0\n${marker}\n`);
 assert.equal(decoded.status, 'result');
 assert.equal(decoded.code, 0);
 assert.equal(decoded.output, 'ok');
 assert.equal(decoded.confinement, 'workspace-direct');

 const directAuth = createWorkspaceTerminalAuthorization({
  workspace: { forTerminal: () => ({ workspaceId: 'ws1', root, path: root, identity: { hostname: 'h1', uid: 1000, machineId: 'm1', account: 'u1' } }) },
  connections: {
   runWorkspaceCommand: async ({ mode }) => {
    if (mode === 'write') return { status: 'destructive', code: 0, output: `${root}/out.dat\n` };
    if (mode === 'confined' || mode === 'confined_overwrite') return { status: 'result', code: 0, output: 'ok', confinement: 'workspace-direct' };
    return { status: 'result', code: 0, output: 'ok' };
   },
  },
  current: () => ({ provider: 'deepseek', threadId: 't-1' }),
 });
 const directConfined = await directAuth.execute({
  leaseId: 'l1',
  requestId: 'req-direct-1',
  command: 'python3 analyze.py',
  scope: { provider: 'deepseek', threadId: 't-1', checkCurrent: () => true },
  ref: { resourceId: 'ssh:1', resourceName: 'cluster-a', connectionId: 'c1', profileId: 'p1', profileVersion: 1 },
  channel: ['command', 'l1'],
  assertCurrent: () => {},
 });
 assert.equal(directConfined.execution_status, 'completed');

 const directOverwrite = await directAuth.execute({
  leaseId: 'l1',
  requestId: 'req-direct-2',
  command: 'echo hi > out.dat',
  scope: { provider: 'deepseek', threadId: 't-1', checkCurrent: () => true },
  ref: { resourceId: 'ssh:1', resourceName: 'cluster-a', connectionId: 'c1', profileId: 'p1', profileVersion: 1 },
  channel: ['command', 'l1'],
  assertCurrent: () => {},
 });
 assert.equal(directOverwrite.execution_status, 'completed');
});
