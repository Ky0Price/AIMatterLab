import {readSource} from './portable-canvas.mjs';

const app='frontend/app/App.tsx';
const clusters='frontend/features/cluster/ClusterPage.tsx';
const connection='frontend/features/cluster/SshConnectionGuide.tsx';
const deployment='frontend/features/workflows/DeploymentPanel.tsx';
const guide='frontend/features/compute/ComputeConnectionGuide.tsx';

function anchor(file,marker) {
  const line=readSource(file).split('\n').findIndex(row=>row.includes(marker));
  if(line<0)throw Error(`Missing worker recovery source ${file} ${marker}`);
  return `${file}:${line+1}`;
}

export function reviseOriginalWorkerUpdate(graph) {
  const owners=new Map(graph.states.flatMap(owner=>owner.variants.map(variant=>[variant.id,owner])));
  const review=anchor(app,'async function reviewOriginalWorkerUpdate(');
  const hostedReview=anchor(app,'function reviewHostedRecordService(');
  const updateLabel='按原来源更新作业服务';
  function add(from,to,kind,button,when,gain,source,otherSources=[]) {
    const owner=owners.get(from),target=owners.get(to).id;
    let edge=owner.edges.find(row=>row.kind===kind&&row.button===button&&row.to===target);
    if(!edge)owner.edges.push(edge={kind,button,to:target,cases:[]});
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src:source,otherSources});
  }
  const originalReview=anchor(connection,'onWorkerUpdate||onReviewResources');
  add('ops.auth.error','ops.chooser.service','nav','恢复此流程的连接／按原来源更新作业服务',
    '原作业归属当前流程，且保存的原来源是 SSH。私有认证已完成关闭。',
    '打开原 SSH 档案版本的作业服务设置。已核对的原主连接可直接使用，缺少连接证明时由用户选择。',originalReview,[review]);
  add('ops.auth.error','term.ssh.runtimeDiff','nav','恢复此流程的连接／按原来源更新作业服务',
    '原流程仍与已核对的托管 SSH 记录来源及代次一致，且托管服务使用不同构建。',
    '打开原托管终端的版本审阅。仅在核对所选服务并明确确认之后才更新。',originalReview,[review,hostedReview]);
  add('ops.auth.error','ops.resources','nav','核对计算资源',
    '独立历史作业没有可证明的流程来源，私有核对提示需要恢复原连接或更新服务。',
    '先关闭私有核对，再打开计算资源控制台供人工查看。此动作没有连接或更新服务。',originalReview,[anchor(app,'onReviewResources={sshGuide.standalone?openComputeConsole')]);

  const clusterReview=anchor(clusters,'onReviewWorkerUpdate().catch(onError)');
  const queueReview=anchor(clusters,'className="cluster-queues-section"');
  for(const [from,source] of [['ops.cluster',clusterReview],['ops.cluster.queues',queueReview]]){
    add(from,'ops.chooser.service','nav',updateLabel,
      '当前集群功能需较新的作业服务。已知原流程 SSH 档案版本，或已核对当前 SSH 资源。',
      '打开对应档案的作业服务设置。仅后续明确确认才更新。',source,[review]);
    add(from,'term.ssh.runtimeDiff','nav',updateLabel,
      '此流程原来源与已核对的托管 SSH 记录来源及代次一致，托管构建不同。',
      '打开原托管终端的构建对照，不改变当前作业状态。',source,[review,hostedReview]);
  }

  const deploy=owners.get('work.deploy');
  for(const edge of deploy.edges)if(edge.button===updateLabel){
    edge.cases=edge.cases.filter(row=>row.fromVariant!=='work.deploy'||row.toVariant!=='work.deploy_context');
  }
  deploy.edges=deploy.edges.filter(edge=>edge.cases.length);
  const deploymentReview=anchor(deployment,"connectionAction==='update'&&onReviewWorkerUpdate");
  add('work.deploy','ops.wsl.loading','nav',updateLabel,
    '当前流程的原 WSL 服务版本需要核对，且没有正在提交的操作。',
    '进入原 WSL 连接向导并保留发行版、目录和端口。仅显式确认才会发送更新。',deploymentReview,[review]);
  add('work.deploy','ops.chooser.service','nav',updateLabel,
    '当前流程的原 SSH 作业服务版本需要核对，且没有正在提交的操作。',
    '打开原 SSH 档案版本的作业服务设置，等待核对主连接及人工确认。',deploymentReview,[review]);
  add('work.deploy','term.ssh.runtimeDiff','nav',updateLabel,
    '当前流程绑定与已核对托管 SSH 记录来源及代次一致，作业服务构建不同。',
    '打开原托管终端的作业服务版本对照，等待明确更新。',deploymentReview,[review,hostedReview]);
  for(const from of ['ops.clusterRun','ops.clusterRun.stale']){
    add(from,'term.ssh.runtimeDiff','nav','核对原作业连接',
      '当前历史作业来自已核对的托管记录，原服务代次仍匹配且其作业服务构建不同。',
      '打开该代次原托管终端的版本审阅。原记录保持可核对，不会重提作业。',
      anchor('frontend/features/cluster/ClusterRunPage.tsx','onOpenConnections({runId:activeId})'),[hostedReview]);
  }

  add('ops.wsl.connecting','ops.wsl.error','auto','服务记录格式不兼容',
    '原目录还有未完成的作业，启动程序拒绝不兼容的作业记录格式更新。',
    '显示等待现有作业结束的原因。重新核验原服务前不提供再次更新，可先按原来源恢复查看。',
    anchor('backend/main/compute/compute-connection.mjs',"const compatibilityBlocked=failure.code==='job_format_requires_finished_tasks'"),
    [anchor(guide,'job_format_requires_finished_tasks:')]);
}
