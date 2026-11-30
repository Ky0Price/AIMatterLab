// Presentation mirrors Service.resume; the worker remains the authority.
export function runContinuation(engine,mode,status,training=false){
 if(engine==='magus.search')return ['failed','cancelled'].includes(status)&&!training?{allowed:true,reason:null}:{allowed:false,reason:'仅支持已中断的独立搜索；已完成的搜索或训练状态不能用此入口续算。'};
 if(engine==='gpumd.neb')return {allowed:false,reason:'NEB 路径不含优化器状态，请显式创建新的路径计算'};
 if(['gpumd.md','hotpp.train','pydyn.md','pydyn.sampling'].includes(engine))return {allowed:true,reason:null};
 if(engine==='gpumd.sampling')return mode==='static'?{allowed:true,reason:null}:{allowed:false,reason:'当前续算入口仅支持 GPUMD static；历史依赖采样需独立工作流与恢复契约。'};
 return {allowed:false,reason:'此任务没有当前续算入口支持的 checkpoint 契约。'};
}
