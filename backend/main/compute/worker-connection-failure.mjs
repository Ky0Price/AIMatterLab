// Only bounded diagnostic categories reach the UI. Never forward command lines,
// stdout/stderr, connection tokens or arbitrary subprocess errors.
import {isWslAccessDenied,WSL_ACCESS_DENIED_MESSAGE} from '../../../desktop/platform/wsl-access.mjs';
export function workerConnectionFailure(error){
 const text=String(error?.message||'')+' '+String(error?.stderr||'');
 let code='worker_start_failed',message='作业服务启动失败，请检查设置中的计算连接后重连。';
 if(isWslAccessDenied(error)){code='wsl_access_denied';message=WSL_ACCESS_DENIED_MESSAGE;}
 else if(/^RuntimeError: job_format_requires_finished_tasks\s*$/m.test(String(error?.stderr||''))){
  code='job_format_requires_finished_tasks';
  message='此更新与原作业记录格式不兼容，且有作业尚未完成。请等待作业结束后再更新；可按原来源恢复连接以查看作业记录。';
 }
 else if(error?.code==='ENOENT'){code='wsl_unavailable';message='未找到 WSL，请先安装或启用 WSL，再连接计算环境。';}
 else if(/WSL_E_DISTRO_NOT_FOUND|WSL_E_DEFAULT_DISTRO_NOT_FOUND|no distribution|发行版不存在/i.test(text)){code='distribution_not_found';message='未找到所选 WSL 发行版，请在设置的计算连接中更正名称。';}
 else if(error?.killed||['ETIMEDOUT','ABORT_ERR'].includes(error?.code)||/timed out|timeout/i.test(text)){code='worker_connection_timeout';message='连接作业服务超时，请检查 WSL 状态后重新连接。';}
 return {code,message};
}
