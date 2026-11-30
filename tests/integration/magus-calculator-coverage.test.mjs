import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {audit} from '../../scripts/check-magus-calculator-coverage.mjs';

const text=await readFile(new URL('../../docs/magus-calculator-status.md',import.meta.url),'utf8');
const inv=JSON.parse(await readFile(new URL('../../contracts/tools/magus-native-inventory.json',import.meta.url),'utf8'));
const line=text.split('\n').find(l=>l.startsWith('| `xtb`'));
test('every native calculator and connector has exactly one coverage entry',()=>{
 const report=audit(text,inv);assert.equal(report.calculator_names,39);assert.equal(report.connector_names.length,2);
 assert.deepEqual(new Set([...report.names_with_reported_scientific_runs,...report.names_without_reported_scientific_runs]),new Set(Object.keys(inv.calculators)));
});
for(const [label,doc,reason] of [['omitted',text.replace(line+'\n',''),/Missing calculators: xtb/],['duplicate',text.replace(line,line+'\n'+line),/Duplicate calculators name/],['unknown',text.replace(line,line.replace('`xtb`','`wrong`')),/Unknown calculators name/]]){
 test(`reject ${label} calculator coverage`,()=>assert.throws(()=>audit(doc,inv),reason));
}
