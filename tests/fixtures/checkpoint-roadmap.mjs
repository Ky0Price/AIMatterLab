// Synthetic planning graph for visual regression only; no files or scientific commands are executed.
const resource=(id,label,short_label=label)=>({id,label,short_label,basis:'user'});
const temperatures=[248,253,258,263];
const ports=values=>values.map(resource=>({port:resource,resource}));
const step=(id,label,inputs,outputs,depends_on=[])=>({id,tool:'example.'+id,label,short_label:label,inputs:ports(inputs),outputs:ports(outputs),...(depends_on.length?{depends_on}:{})});
export const checkpointFixtureName='冰水两相界面与温度收敛（布局夹具）';
export const checkpointInputs=['train-data','test-data','ice-run','water-run','interface-run','ice-xyz','water-xyz'];
export const checkpointTemperatures=temperatures;
export default {
 schema_version:1,
 resources:[
  resource('train-data','训练集 train.xyz','train.xyz'),resource('test-data','独立测试集 test.xyz','test.xyz'),
  resource('ice-run','冰相平衡控制 ice/run.in','run.in'),resource('water-run','水相平衡控制 water/run.in','run.in'),
  resource('interface-run','界面采样控制 interface/run.in','run.in'),resource('ice-xyz','冰相初始结构','冰相结构'),resource('water-xyz','水相初始结构','水相结构'),
  resource('potential','训练产生的 NEP 势文件 nep.txt','NEP 势'),resource('errors','独立测试误差摘要','测试误差'),
  resource('ice','平衡冰相构型','平衡冰相'),resource('water','平衡水相构型','平衡水相'),resource('coexist','冰水两相初始界面','两相构型'),
  ...temperatures.map(k=>resource('interface-'+k,k+' K 界面轨迹',k+' K 轨迹')),
  resource('trend','跨温度界面生长趋势','界面趋势'),resource('report','二分收敛温度报告','收敛报告'),
 ],
 inputs:checkpointInputs,
 steps:[
  step('review','输入审阅',['train-data','test-data','ice-run','water-run','interface-run'],[]),
  step('train','NEP 势训练',['train-data'],['potential'],['review']),
  step('evaluate','独立评估',['potential','test-data'],['errors']),
  step('ice-equilibrate','冰相平衡',['potential','ice-xyz','ice-run'],['ice'],['evaluate']),
  step('water-equilibrate','水相平衡',['potential','water-xyz','water-run'],['water'],['evaluate']),
  step('assemble','构建冰水两相',['ice','water','interface-run'],['coexist']),
  ...temperatures.map(k=>step('sample-'+k,k+' K 采样',['coexist','potential','interface-run'],['interface-'+k])),
  step('summarize','界面汇总',temperatures.map(k=>'interface-'+k),['trend']),
  step('converge','二分收敛',['trend','potential','interface-run'],['report']),
 ],
 outputs:['errors','report'],
};
