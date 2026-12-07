const units={
 gpu_hour:['GPU 小时','GPU-hour'],cpu_hour:['CPU 核小时','CPU-hour'],
 node_hour:['节点小时','node-hour'],job_hour:['作业小时','job-hour']
};

export function billingSummary(billing,language='zh'){
 if(!billing?.estimate)return [];
 const en=language==='en',say=(zh,english)=>en?english:zh;
 const {estimate,rate,user_max_seconds,site_max_seconds}=billing;
 const unit=units[estimate.unit]?.[en?1:0];
 const parts=[];
 if(rate&&unit)parts.push(say('单价','Rate')+' '+rate.amount+' '+rate.currency+' / '+unit);
 if(estimate.quantity!=null)parts.push(say('计费数量','Billing quantity')+' '+estimate.quantity);
 if(estimate.expected_seconds!=null)parts.push(say('预计耗时','Expected runtime')+' '+estimate.expected_seconds+' s');
 if(estimate.amount!=null)parts.push(say('预计费用','Estimated cost')+' '+estimate.amount+' '+estimate.currency);
 else {
  const fields={rate:say('单价','rate'),expected_seconds:say('同类任务耗时','typical runtime'),quantity:say('计费数量','billing quantity')};
  const missing=(estimate.unknowns??[]).map(key=>fields[key]).filter(Boolean);
  parts.push(say('费用待估','Estimate unavailable')+(missing.length?' · '+missing.join(en?', ':'、'):''));
 }
 if(user_max_seconds!=null)parts.push(say('用户时限','User time limit')+' '+user_max_seconds+' s');
 if(site_max_seconds!=null)parts.push(say('站点时限','Site time limit')+' '+site_max_seconds+' s');
 return parts;
}
