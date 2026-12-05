import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createSshConnections} from '../../desktop/platform/terminal-service/ssh-connection.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {commandTimeoutMs,commandCaptureLimit,commandDisplayLimit} from '../../contracts/compute/ssh-command-receipt.mjs';

const profile = {id:'workspace-fixture',version:1,kind:'ssh',mode:'interactive',host:'fixture.invalid',
  username:'fixture',port:22,ssh_client:'/usr/bin/ssh',proxy_jump:[]};
const identity = {account:'fixture',uid:1000,hostname:'fixture-host',machineId:'fixture-machine'};
const root = '/home/fixture/AIMatterLab';
const workspaceKey = [identity.hostname,identity.uid,identity.machineId,identity.account,root];
const noService = {status:'new',namespace:'ws-'+createHash('sha256').update(JSON.stringify(workspaceKey)).digest('hex')};
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

async function nativeWorkspace(t,options={}) {
  let onData, onExit, nonce, sequence = 0;
  const writes = [], messages = [];
  const term = {
    onData(fn) { onData = fn; },
    onExit(fn) { onExit = fn; },
    kill() { onExit({exitCode:0}); },
    resize() {},
    write(value) {
      writes.push(value);
      if (value.startsWith('[')) messages.push(JSON.parse(value));
    },
  };
  const manager = createSshConnections({...options,sessions:new Map(),pty:{spawn:()=>term},
    host:{allocate:()=>({native:true,file:process.execPath,args:['-tt'],cwd:process.cwd(),env:{}})}});
  t.after(() => manager.closeAll());
  const connection = await manager.open({profile,profileId:profile.id,profileVersion:1,requestId:'workspace-login'});
  const ref = {connectionId:connection.connectionId,profileId:profile.id,profileVersion:1};
  const login = manager.completeLogin({connectionId:ref.connectionId,requestId:'workspace-login',userConfirmed:true});
  const proof = writes[0].match(/'([a-f0-9]{48})__'/)[1];
  onData('\r\n__AIM_SHELL_' + proof + '__\r\n');
  assert.equal((await login).login.status, 'complete');

  function frame(...message) {
    onData('__AIM_RELAY_' + nonce + '__:' + JSON.stringify([++sequence,...message]) + ':__AIM_END__\r\n');
  }
  function ready() {
    const bootstrap = writes.find(value => value.startsWith('/bin/sh -c '));
    assert(bootstrap, 'relay bootstrap was dispatched on the original login');
    nonce = bootstrap.match(/'([a-f0-9]{48})__'\r$/)[1];
    frame('ready', nonce);
  }
  function result(command, state, serviceLine=JSON.stringify(noService)) {
    assert.equal(command?.[0], 'exec');
    const [,id, script] = command;
    const marker = script.match(/__AIM_WORKSPACE_[a-f0-9]{40}__/)[0];
    const data = [marker,state,identity.account,identity.uid,identity.hostname,identity.machineId,
      '/home/fixture',root,'-',marker,serviceLine,''].join('\n');
    frame('opened', id, 901);
    frame('data', id, Buffer.from(data).toString('base64'));
    frame('exit', id, 0);
  }
  function pong(request) {
    assert.equal(request?.[0], 'ping');
    frame('pong', request[1]);
  }
  return {manager,ref,messages,ready,result,pong,frame};
}

test('an actual command deadline cancels just the original exec channel',async t=>{
 const f=await nativeWorkspace(t,{commandTimeout:40});
 const result=assert.rejects(f.manager.runWorkspaceCommand({...f.ref,root,cwd:root,identity,mode:'confined',
  args:['printf "%s" inventory | wc -c\nprintf done']}),{code:'ssh_command_timeout'});
 await nextTurn();f.ready();await nextTurn();
 const [,channel]=f.messages[0];f.frame('opened',channel,901);
 await result;
 assert.deepEqual(f.messages.map(row=>row[0]),['exec','close']);
 assert.equal(f.manager.list().connections[0].status,'authenticated');
});

test('ordinary commands run beyond the original 10s and keep their footer after large output',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=await nativeWorkspace(t);
 const result=f.manager.runWorkspaceCommand({...f.ref,root,cwd:root,identity,mode:'confined',
  args:['printf analysis | wc -c\nprintf done']});
 await nextTurn();f.ready();await nextTurn();
 const [,channel,command]=f.messages[0],marker=command.match(/__AIM_COMMAND_[a-f0-9]{40}__/)[0];
 f.frame('opened',channel,901);await nextTurn();
 t.mock.timers.tick(14000);
 assert.equal(f.messages.length,1);assert(commandTimeoutMs>14000);
 const output='a'.repeat(40000)+'no-newline';
 const bytes=Buffer.from(marker+'sandbox:landlock\n'+output+'\n'+marker+'\nresult\n17\n'+marker+'\n');
 for(let at=0;at<bytes.length;at+=256)f.frame('data',channel,bytes.subarray(at,at+256).toString('base64'));
 f.frame('exit',channel,0);await nextTurn();f.pong(f.messages.at(-1));
 const observed=await result;
 assert.equal(observed.code,17);assert.equal(observed.confinement,'landlock');
 assert.equal(observed.output_truncated,true);assert.equal(observed.output_bytes,Buffer.byteLength(output));
 assert(Buffer.byteLength(observed.output)<=commandDisplayLimit);assert(observed.output.endsWith('no-newline'));
});

test('command channel exit, malformed footer, sandbox proof and capture limit have separate receipts',async t=>{
 for(const fault of ['channel_exit','receipt_invalid','confinement_unconfirmed','output_limit']){
  const f=await nativeWorkspace(t);
  const result=assert.rejects(f.manager.runWorkspaceCommand({...f.ref,root,cwd:root,identity,mode:'confined',
   args:['printf value | wc -c']}),{code:'ssh_command_'+fault});
  await nextTurn();f.ready();await nextTurn();
  const [,channel,command]=f.messages[0],marker=command.match(/__AIM_COMMAND_[a-f0-9]{40}__/)[0];
  f.frame('opened',channel,902);await nextTurn();
  if(fault==='output_limit'){
   const chunk=Buffer.alloc(256,97).toString('base64');
   for(let count=0;count<=commandCaptureLimit/256;count++)f.frame('data',channel,chunk);
  }else{
   f.frame('data',channel,Buffer.from(fault==='confinement_unconfirmed'?'value\n'+marker+'\nresult\n0\n'+marker+'\n':'partial').toString('base64'));
   f.frame('exit',channel,fault==='channel_exit'?3:0);await nextTurn();
   if(fault!=='channel_exit')f.pong(f.messages.at(-1));
  }
  await result;
  assert.equal(f.messages.filter(packet=>packet[0]==='exec').length,1);
 }
});

test('e4c21903: a lost proof retries on the original SSH route without repeating directory confirmation', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  await checkGenerated(async ({index, integer}) => {
    const f = await nativeWorkspace(t);
    const request = async (confirm, start, dropBefore, dropAfter) => {
      const pending = f.manager.workspace({...f.ref, mode:confirm ? 'confirm' : 'preview', ...confirm ? {directory:root, expected:identity}: {}});
      void pending.catch(() => {});
      await nextTurn();
      if (!confirm) { f.ready(); await nextTurn(); }
      let offset = start;
      async function proof(drop) {
        const first = f.messages[offset++];
        assert.equal(first[0], 'ping');
        if (drop) {
          const early = integer(0, 4999);
          t.mock.timers.tick(early);
          assert.equal(f.messages.length, offset, 'Ownership proof remains pending until its deadline');
          t.mock.timers.tick(5000-early);
          await nextTurn();
          const retry = f.messages[offset++];
          assert.equal(retry?.[0], 'ping', 'The original SSH channel must send another ownership proof');
          assert.notEqual(first[1], retry[1]);
          f.pong(first);
          f.pong(retry);
        } else f.pong(first);
        await nextTurn();
      }
      if (confirm) await proof(dropBefore);
      f.result(f.messages[offset++], confirm ? 'ok' : 'missing');
      await nextTurn();
      await proof(dropAfter);
      const value = await pending;
      assert.deepEqual(value.identity, identity);
      assert.equal(value.root, root);
      assert.equal(value.ready, confirm);
      assert.equal(f.messages.slice(start).filter(([type]) => type==='exec').length, 1);
      return offset;
    };
    try {
      const next = await request(false, 0, false, !!(index & 1));
      await request(true, next, !!(index & 2), !!(index & 4));
    } finally {
      await f.manager.closeAll();
    }
  });
});

test('the first Windows workspace preview survives a lost postflight pong, and confirm executes only once across proof retries', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = await nativeWorkspace(t);
  const preview = f.manager.workspace({...f.ref,mode:'preview'});
  // Capture the eventual rejection before advancing the deadline.
  void preview.catch(() => {});
  await nextTurn();
  f.ready();
  await nextTurn();
  f.result(f.messages[0], 'missing');
  await nextTurn();
  assert.equal(f.messages[1]?.[0], 'ping');
  t.mock.timers.tick(5000);
  await nextTurn();
  assert.equal(f.messages[2]?.[0], 'ping', 'each timed-out proof gets a fresh challenge');
  assert.notEqual(f.messages[1][1], f.messages[2][1]);
  f.pong(f.messages[1]);
  f.pong(f.messages[2]);
  assert.deepEqual(await preview,{root,home:'/home/fixture',identity,ready:false,service:noService});

  const confirm = f.manager.workspace({...f.ref,mode:'confirm',directory:root,expected:identity});
  void confirm.catch(() => {});
  await nextTurn();
  assert.equal(f.messages[3]?.[0], 'ping');
  t.mock.timers.tick(5000);
  await nextTurn();
  f.pong(f.messages[4]);
  await nextTurn();
  f.result(f.messages[5], 'ok');
  await nextTurn();
  assert.equal(f.messages[6]?.[0], 'ping');
  t.mock.timers.tick(5000);
  await nextTurn();
  f.pong(f.messages[7]);
  assert.deepEqual(await confirm,{root,home:'/home/fixture',identity,ready:true,service:noService});
  assert.deepEqual(f.messages.map(([type]) => type),['exec','ping','ping','ping','ping','exec','ping','ping']);
});

test('a workspace exec timeout is distinct from a proof timeout and closes only the original command', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = await nativeWorkspace(t);
  const pending = assert.rejects(f.manager.workspace({...f.ref,mode:'confirm',directory:root,expected:identity}),{code:'ssh_workspace_timeout'});
  await nextTurn();
  f.ready();
  await nextTurn();
  assert.equal(f.messages[0]?.[0], 'exec');
  const [,channel] = f.messages[0];
  f.frame('opened',channel,902);
  await nextTurn();
  t.mock.timers.tick(10000);
  assert.equal(f.messages.length,1, 'the directory command can outlive the ordinary command budget');
  t.mock.timers.tick(20000);
  await pending;
  assert.deepEqual(f.messages.slice(1),[['close',channel]]);
  assert.equal(f.manager.list().connections[0].status,'authenticated');
});

test('an authenticated workspace returns no usable receipt when service discovery is missing or invalid', async t => {
  const f = await nativeWorkspace(t);
  const invalidReplies = ['', '{"status":', JSON.stringify({status:'offline',namespace:profile.id,root:'/wrong-service-root'})];
  for (const [index, reply] of invalidReplies.entries()) {
    const pending = assert.rejects(f.manager.workspace({...f.ref,mode:'preview'}),{code:'ssh_workspace_unconfirmed'});
    await nextTurn();
    if(index===0){
      f.ready();
      await nextTurn();
    } else {
      f.pong(f.messages.at(-1));
      await nextTurn();
    }
    f.result(f.messages.at(-1), 'ok', reply);
    await nextTurn();
    f.pong(f.messages.at(-1));
    await pending;
  }
  assert.equal(f.manager.list().connections[0].status,'authenticated');
});

test('a workspace proof retry stops at the original profile generation and never renews an ordinary workspace command', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = await nativeWorkspace(t);
  const preview = f.manager.workspace({...f.ref,mode:'preview'});
  await nextTurn();
  f.ready();
  await nextTurn();
  f.result(f.messages[0], 'ok');
  await nextTurn();
  f.pong(f.messages[1]);
  await preview;

  const command = f.manager.runWorkspaceCommand({...f.ref,root,cwd:root,identity,mode:'read',args:['pwd']});
  const commandTimeout = assert.rejects(command,{code:'ssh_command_preflight_timeout'});
  await nextTurn();
  assert.equal(f.messages[2]?.[0],'ping');
  t.mock.timers.tick(5000);
  await commandTimeout;
  assert.equal(f.messages.length,3);

  const stale = assert.rejects(f.manager.workspace({...f.ref,mode:'preview'}),{code:'ssh_connection_changed'});
  await nextTurn();
  const next = {...profile,version:2,serviceEnvironment:{python:'python3'}};
  const update = f.manager.prepareProfileUpdate({token:'fixture-update',profileId:profile.id,previousVersion:1,next});
  f.manager.commitProfileUpdate({token:update.token,profile:next});
  t.mock.timers.tick(5000);
  await stale;
  assert.deepEqual(f.messages.map(([type]) => type),['exec','ping','ping','ping']);
});
