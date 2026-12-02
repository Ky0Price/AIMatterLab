export const runObservationRequestPrefix='observe-run-';
export function isRunObservationRequest(method,target,mcp){
 if(mcp)return false;
 if(method==='GET')return ['/api/health','/api/runs','/api/cluster-runs'].includes(target);
 return method==='POST'&&['/api/cluster/observation','/api/run/log'].includes(target);
}
