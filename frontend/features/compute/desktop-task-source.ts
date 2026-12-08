// Shared copy for source observation and saved workflow pages.
export function desktopTaskSourceNotice(reason:string){
 return reason==='local_compute_retired'
  ? '本地 WSL 作业服务已移除。已保存的历史仍可查看；不会切换连接或重新提交。'
  : '此草稿缺少已核对的原作业服务。已保存的参数与文件记录仍可查看；不会关联到其他连接。';
}
