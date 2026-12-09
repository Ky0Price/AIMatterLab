import test from 'node:test';
import assert from 'node:assert/strict';
import {connectionHasTerminal,managedTerminalKey,nextTerminalKey,orderTerminalKeys,sharedTerminalKey,shellForConnection,shellInScope,standaloneTerminal} from '../../frontend/features/terminal/terminal-tabs.mjs';

const master={connectionId:'conn/A',profileId:'profile',profileVersion:3,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}};

test('tab identity uses the complete opaque ID and distinguishes masters and lanes',()=>{
 const keys=[sharedTerminalKey('same-prefix-a'),sharedTerminalKey('same-prefix-b'),
  managedTerminalKey('conn/A','auth'),managedTerminalKey('conn/A','connection'),
  managedTerminalKey('conn/A','shell','same-prefix-a'),managedTerminalKey('conn/B','shell','same-prefix-a')];
 assert.equal(new Set(keys).size,keys.length);
 assert.equal(managedTerminalKey('conn/A','shell','same-prefix-a'),keys[4]);
 assert.notEqual(managedTerminalKey('A/B','shell','C'),managedTerminalKey('A','shell','B/C'));
});

test('catalogue updates retain tab order and closing chooses the surviving adjacent tab',()=>{
 assert.deepEqual(orderTerminalKeys(['A','B','C'],['C','B','D','A','B']),['A','B','C','D']);
 assert.deepEqual(orderTerminalKeys(['A','B','C'],['C','A']),['A','C']);
 assert.equal(nextTerminalKey(['A','B','C'],'B'),'C');
 assert.equal(nextTerminalKey(['A','B'],'B'),'A');
 assert.equal(nextTerminalKey(['A'],'A'),undefined);
 assert.equal(nextTerminalKey(['A'],'B'),undefined);
});

test('managed tab discovery preserves private auth and conversation boundaries',()=>{
 assert.equal(connectionHasTerminal(master),true);
 assert.equal(connectionHasTerminal({...master,status:'authenticating',authentication:'pending'}),true);
 assert.equal(connectionHasTerminal({...master,status:'unavailable',authentication:'lost',retainedAuthOutput:true}),true);
 assert.equal(connectionHasTerminal({...master,status:'authenticated',authentication:'lost'}),false);
 assert.equal(connectionHasTerminal({...master,status:'closed'}),false);
 const shell={kind:'ssh',sessionId:'A',connectionId:master.connectionId,resource:{kind:'ssh-connection',connectionId:master.connectionId,profileId:master.profileId,profileVersion:3}};
 assert.equal(shellForConnection(shell,master),true);
 assert.equal(shellForConnection(shell,{...master,connectionId:'B'}),false);
 assert.equal(shellForConnection(shell,{...master,profileVersion:2}),false);
 assert.equal(shellInScope({...shell,conversationTerminal:true,currentConversation:false}),false);
 assert.equal(shellInScope({...shell,conversationTerminal:true,currentConversation:true}),true);
 assert.equal(standaloneTerminal(shell),false);
 assert.equal(standaloneTerminal({...shell,connectionId:undefined}),false);
 assert.equal(standaloneTerminal({kind:'ssh',sessionId:'A'}),true);
});
