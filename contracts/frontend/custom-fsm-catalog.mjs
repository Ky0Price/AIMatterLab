// Each action opens an existing renderer entry point. No action carries arguments
// from the profile, dispatches IPC, or invokes the underlying privileged operation.
const destinations = [
 ['app.home','home','工作区','Workspace'],
 ['app.runs','runs','运行记录','Run records'],
 ['app.tools','tools','工具与资源','Tools and resources'],
 ['ops.resources','compute-resources','计算资源','Computing resources'],
 ['ops.chooser','connect-compute','连接计算资源','Connect compute resources'],
 ['app.skills','skills','技能库','Skills'],
 ['app.settings','settings','设置','Settings'],
 ['chat.history.list','history','历史会话','Conversation history'],
 ['app.projects','projects','计算项目','Compute projects'],
 ['app.updates','software-updates','软件更新','Software update'],
 ['app.relations','relations','工具关系图','Tool relationships'],
 ['ops.environments','environments','计算环境','Compute environments'],
 ['ops.cluster','ssh','SSH 集群','SSH clusters'],
 ['app.commands','search','搜索与命令','Search and commands'],
 ['app.packages','extensions','第三方工具包','Third-party tool packages'],
 ['work.training','training','模型与训练','Models and training'],
 ['work.bias','bias','Bias 实验室','Bias lab'],
 ['work.assets','assets','数据资产','Data assets'],
 ['work.deploy_index','deployment','部署与执行','Deployment and execution'],
];
const actionOnly = [
 ['chat.select.new','new-conversation','新对话','New conversation'],
 ['chat.options.newWorkflow','new-computation','新建计算','New computation'],
];
const placements = [
 {id:'sidebar',label:'展开的侧栏',labelEn:'Expanded sidebar'},
 {id:'rail',label:'收起的导航栏',labelEn:'Collapsed navigation rail'},
 {id:'workspace-header',label:'工作区顶部',labelEn:'Workspace header'},
];
const reusableButtons = ['home','runs','tools','compute-resources','search','history','settings'];

export const frontendFsmLimits = Object.freeze({id:96,label:80,description:500,prompt:2000,coordinate:100000,nodes:64,edges:128,buttons:128,changes:100,baseRevision:160});
export const frontendFsmCustomId = /^user\.[a-z0-9][a-z0-9._-]*$/;
export const frontendFsmBuiltinButtonId = /^builtin\.[a-z0-9][a-z0-9._-]*$/;
export const frontendFsmDraftTarget = 'chat.composer.draft';

export function frontendFsmCatalog(publishedNodeIds) {
 const nodes = destinations.filter(([id])=>publishedNodeIds.has(id)).map(([id,action,label,labelEn])=>({id,action,label,labelEn}));
 const actions = [...destinations,...actionOnly].filter(([id])=>publishedNodeIds.has(id)).map(([,id,label,labelEn])=>({id,label,labelEn}));
 const buttons = ['sidebar','rail'].flatMap(placement=>actions.filter(({id})=>reusableButtons.includes(id))
  .map(({id,label,labelEn})=>({id:`builtin.${placement}.${id}`,label,labelEn,placement,action:{kind:'action',id}})));
 const draft=publishedNodeIds.has(frontendFsmDraftTarget)?{target:frontendFsmDraftTarget,maxLength:frontendFsmLimits.prompt}:null;
 return {nodes,actions,placements:placements.map(value=>({...value})),buttons,draft};
}
