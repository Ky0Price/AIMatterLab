export function toolInstallDialog(plan,language) {
 const english=language==='en';
 const count=plan.tests.length;
 const scope=english?'CPU worker engineering reference':'CPU 作业服务的工程参考配置';
 const tests=english?count+(count===1?' test':' tests'):count+' 项测试';
 return {
  type:'question',buttons:english?['Cancel','Install and test']:['取消','安装并测试'],defaultId:0,cancelId:0,
  message:english?'Install and test this tool?':'安装并测试这个工具？',
  detail:[plan.package_id,scope,plan.target.project_id,plan.target.environment_id,plan.installed_prefix,tests].join('\n'),
 };
}
