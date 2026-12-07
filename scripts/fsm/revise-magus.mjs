import {readFileSync} from 'node:fs';
import {tools} from '../../frontend/features/workflows/workflow-catalog.mjs';

// Retain MAGUS entry points alongside the upstream physical-workspace model.
const source=(file,needle)=>{
  const path='frontend/'+file;
  const index=readFileSync(new URL('../../'+path,import.meta.url),'utf8').split(/\r?\n/).findIndex(line=>line.includes(needle));
  if(index<0)throw Error('Missing MAGUS source '+needle+' in '+path);
  return path+':'+(index+1);
};
export function reviseMagus(graph){
  const owners=new Map(graph.states.flatMap(state=>state.variants.map(variant=>[variant.id,state])));
  const addVariant=(parent,id,label,see,can,src)=>{
    const state=owners.get(parent);state.variants.push({id,label,see,can,src});owners.set(id,state);
  };
  const add=(fromVariant,toVariant,button,kind,when,gain,src)=>{
    const state=owners.get(fromVariant),to=owners.get(toVariant).id;
    let edge=state.edges.find(edge=>edge.button===button&&edge.kind===kind&&edge.to===to);
    if(!edge)state.edges.push(edge={button,kind,to,cases:[]});
    edge.cases.push({fromVariant,toVariant,when,gain,src});
  };
  const page=needle=>source('features/workflows/Workflows.tsx',needle);
  const jobs=needle=>source('features/tools/MagusResourceJobs.tsx',needle);
  const setup=needle=>source('features/tools/ResourceToolSetup.tsx',needle);
  const results=needle=>source('features/cluster/ClusterResults.tsx',needle);
  addVariant('app.tool.md','app.tool.magus','MAGUS 结构生成与搜索',
    '已有的 MAGUS 本地草稿入口、计算与搜索模板，以及所选 SSH 资源的功能与队列入口。',
    '在已授权本地项目准备草稿，或到选定远端资源核对已测试功能；不会隐式安装模型。',page("{id==='magus'?"));
  add('app.tools','app.tool.magus','MAGUS 结构生成与搜索','nav','选择工具目录中的 MAGUS。','打开 MAGUS 页面，保留原生功能和计算器入口。',source('features/workflows/workflow-catalog.mjs',"{id:'magus'"));
  const magus=tools.find(tool=>tool.id==='magus');
  for(const label of magus.capabilities)add('app.tool.magus','app.raw',label,'nav',
    '已连接本地作业服务并选择允许计算的项目。','打开相应 MAGUS 输入草稿，绑定用户文件并人工审阅后才提交。',page('data-testid="magus-draft-actions"'));
  add('app.tool.magus','app.raw','计算器与原生操作模板','nav','本地项目已授权，用户明确选择所需模板。',
    '保持现有计算器、设备、输入端口和原生参数，不下载模型或改变已注册环境。',page('data-testid="magus-dftb"'));
  add('app.tool.magus','app.resourceTool','在此资源选择 MAGUS 功能和队列','nav','当前明确选中可用 SSH 资源。',
    '在该资源打开 MAGUS 配置与科学作业入口，不切换到当前全局服务。',page('data-testid="magus-open-selected-resource"'));
  add('app.resourceTool','app.rt.custom','选择此资源的 MAGUS 功能','input','原资源已返回 MAGUS 配方，当前没有其他操作。',
    '选取既有配方，继续核对项目、环境、队列、测试输入和安装步骤。',setup('data-testid="magus-queue-recipe"'));
  addVariant('app.resourceTool','app.magus.draft','MAGUS · 项目科学作业草稿',
    '原资源上已测试的功能、项目、环境和队列，以及用户绑定的输入、参数与资源。',
    '仅选择该项目的有效安装，准备独立科学作业的审阅草稿。',jobs('data-testid="magus-science-target"'));
  addVariant('app.resourceTool','app.magus.review','MAGUS · 原队列作业审阅',
    '原作业 ID、冻结输入散列、提交脚本、执行状态和结果回收区。',
    '审阅后提交一次；反馈未知时核对原作业，不自动重投。',jobs('data-testid="magus-science-review"'));
  add('app.resourceTool','app.magus.draft','项目、环境、队列与功能','input','当前资源具有该项目的已测试 MAGUS 功能。',
    '选择精确项目及安装，显示该配方的输入与参数；切换物理工作区后清除原作业审阅。',jobs('data-testid="magus-science-target"'));
  add('app.resourceTool','app.magus.review','最近的 MAGUS 作业','nav','原资源可用且已选择记录。',
    '读取属于该资源和项目的原作业详情，不提交新作业。',jobs('const open='));
  add('app.magus.draft','app.magus.review','准备科学作业草稿','action','原资源可用，已填写受授权输入和资源限制。',
    '冻结输入并显示原生提交脚本；失败时保留输入，不提交队列。',jobs('data-testid="magus-science-draft"'));
  add('app.magus.review','app.magus.review','审阅完成，提交到集群','action','原资源可用，作业仍为未提交草稿，没有待核对的提交。',
    '按原物理工作区、冻结的 MAGUS 安装和项目授权提交一次；工作区已切换时拒绝旧操作，反馈未知时不重复提交。',jobs('data-testid="magus-science-submit"'));
  add('app.magus.review','app.magus.review','核对原作业状态','action','原资源可用且当前没有其他操作。',
    '核对同一原作业，不创建或重投新作业。',jobs("action:'status'"));
  add('app.magus.review','app.magus.review','取消队列作业','action','原作业仍在运行或排队且用户确认取消。',
    '核对原调度器身份后取消该作业，保留取消回执。',jobs("action:'cancel'"));
  add('app.magus.review','app.magus.review','创建续算草稿','action','原搜索已核实中断，已有原生执行与检查点证据。',
    '沿用原队列、冻结输入和安装创建独立续算草稿，等待人工提交。',jobs('data-testid="magus-queue-restart"'));
  add('app.magus.review','app.magus.draft','返回作业选择','nav','没有未确认的提交或进行中的操作。',
    '返回原资源的功能和项目选择，不删除原作业。',jobs("setRun(null);setKey('')"));
  add('app.magus.review','app.magus.review','回收结果','action','原作业已到终态且原资源可用。',
    '通过原资源专用回调回收文件与原生报告，保留散列和输入来源。',jobs('<ClusterResults'));
  addVariant('ops.clusterRun.results','ops.clusterRun.magusFrames','MAGUS · 已回收结构分帧预览',
    '原生回执核验的结构、帧序号、轨迹散列及模型身份。',
    '在当前原服务逐帧读取；只读历史仅使用其固定服务的文件预览。',results('showing&&trajectory&&!readRun'));
  add('ops.clusterRun.results','ops.clusterRun.magusFrames','查看 MAGUS 结构','action','已回收轨迹、帧索引与原生 MAGUS 回执，且原服务可用。',
    '按原作业和轨迹散列显示结构，不把原资源读取转发给其他作业服务。',results('function open('));
  add('ops.clusterRun.magusFrames','ops.clusterRun.magusFrames','上一帧 / 下一帧','action','原服务可用且目标帧在索引范围内。',
    '核对轨迹身份后显示指定帧，拒绝过期读取结果。',source('features/cluster/MagusFrameViewer.tsx','export default'));
}
