import assert from 'node:assert/strict';
import test from 'node:test';
import {observedRunRevision} from '../../contracts/compute/run-operation-receipt.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('large revision tokens preserve the exact worker observation across JSON and reject rounded numbers',()=>checkGenerated(({integer,index})=>{
 const offset=index===0?'0':BigInt(integer(1,99999))*10n**BigInt(integer(1,36))+BigInt(index);
 const token='r:'+offset;
 const wire=JSON.parse(JSON.stringify({action_revision:token})).action_revision;
 assert.deepEqual(observedRunRevision(wire),{expected_revision:token});
 for(const value of ['r:0'+offset,token+'\n',token+'\r',token+' ',token.slice(2),undefined])
  assert.deepEqual(observedRunRevision(value),{});
 const rounded=JSON.parse((BigInt(Number.MAX_SAFE_INTEGER)+1n+BigInt(index)).toString());
 assert.throws(()=>observedRunRevision(rounded),/cannot verify/);
}));
