import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectYaml} from '../../frontend/features/tools/magus-authoring.mjs';
import {stageTemplateFiles,magusReviewAttachment,reviewableText} from '../../frontend/features/tools/magus-template-review.mjs';
import {isMagusTemplatePath} from '../../contracts/tools/magus-template-text.mjs';

test('review follows actual jobPrefix and includes text templates for both roles',()=>{
 const yaml='MainCalculator: {calculator: [vasp, qe], jobPrefix: [Coarse, Refine]}\nMLCalculator: {calculator: mace, jobPrefix: Learn}\n';
 const names=stageTemplateFiles(inspectYaml(yaml).doc,'search','');
 assert.deepEqual(names,['inputFold/Coarse/INCAR','inputFold/Coarse/KPOINTS','inputFold/Refine/pw.relax','inputFold/Refine/pw.scf','inputFold/Learn/mace_setting.yaml','inputFold/Learn/mace_train.yaml']);
 const {attachment,files,excluded}=magusReviewAttachment({yaml,templates:{[names[0]]:'ENCUT = 520\r\n',[names[1]]:'K spacing example','inputFold/Old/INCAR':'old'}},names,['config.yaml',names[0]]);
 assert.deepEqual(JSON.parse(attachment.text),files);
 assert.deepEqual(files,[{name:'config.yaml',text:yaml},{name:names[0],text:'ENCUT = 520\r\n'}]);
 assert(excluded.some(row=>row.name===names[1]&&row.reason==='not-selected'));
 assert(excluded.some(row=>row.name===names[2]&&row.reason==='missing'));
 assert(!attachment.text.includes('inputFold/Old'));
});
test('binary files, credential-looking text and over-budget material are not attached',()=>{
 for(const name of ['inputFold/VASP/POTCAR','inputFold/QE/species.UPF','inputFold/MACE/model.pt','inputFold/../INCAR','inputFold/DFT/private-key.yaml'])assert.equal(isMagusTemplatePath(name),false);
 for(const text of ['x\0y','password = private','export API_KEY=private','-----BEGIN OPENSSH PRIVATE KEY-----'])assert.equal(reviewableText(text),false);
 const name='inputFold/VASP/INCAR';
 const r=magusReviewAttachment({yaml:'mode: serial\n',templates:{[name]:'x'.repeat(256*1024)}},[name],['config.yaml',name]);
 assert.deepEqual(r.excluded,[{name,reason:'size'}]);
 assert.equal(r.files.length,1);
});
