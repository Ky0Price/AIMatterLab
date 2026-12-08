import {readSource} from './portable-canvas.mjs';
import {frontendFsmCatalog} from '../../contracts/frontend/custom-fsm-catalog.mjs';

// Model the published extension points. Individual users' labels, prompts and graph IDs live in their profiles.
export function reviseCustomization(graph){
 const files={app:'frontend/app/App.tsx',settings:'frontend/features/settings/SettingsPage.tsx',
  form:'frontend/features/ui-customization/CustomFsmSettings.tsx',surface:'frontend/features/ui-customization/CustomFsmSurface.tsx',
  client:'frontend/features/ui-customization/useFrontendFsm.ts'};
 function at(file,needle){
  const line=readSource(files[file]).split('\n').findIndex(row=>row.includes(needle));
  if(line<0)throw Error('Missing frontend customization control '+file+' '+needle);
  return files[file]+':'+(line+1);
 }
 const owners=new Map(graph.states.flatMap(state=>state.variants.map(variant=>[variant.id,state])));
 function state(id,label,see,can,src,parent){
  const entry={id,label,see,can,src};
  const owner=parent?owners.get(parent):{...entry,mergeReason:'',edges:[],variants:[]};
  if(!parent)graph.states.push(owner);
  owner.variants.push(entry);owners.set(id,owner);
 }
 function link(from,to,kind,button,when,gain,src){
  const owner=owners.get(from),target=owners.get(to);
  if(!owner||!target)throw Error('Unknown customization endpoint '+from+' → '+to);
  owner.edges.push({to:target.id,kind,button,cases:[{fromVariant:from,toVariant:to,when,gain,src}]});
 }
 const settings='app.customSettings',editing='app.customSettings.edit',stale='app.customSettings.conflict',saveError='app.customSettings.saveError';
 const surface='app.customNode',links='app.customLinks',pending='app.customControl',upgrade='app.customUpgrade';
 const editor=at('form','data-testid="custom-fsm-editor"'),save=at('form','data-testid="custom-fsm-save"');
 const open=at('settings',"'settings-custom-buttons'"),edgeButton=at('surface','custom-fsm-edge-'),button=at('surface','custom-fsm-button-');
 const guard=at('app','await frontendFsm.activate('),node=at('surface','data-testid="custom-fsm-surface"');
 const prompt=at('app','data-testid="custom-fsm-upgrade"'),review=at('form','data-testid="custom-fsm-review"');
 state(settings,'自定义按钮','用户区的按钮、节点、连线、内置覆盖与版本兼容提示。','增改个人配置、恢复内置按钮，或请 Agent 协助合并。',open);
 state(editing,'编辑个人配置','名称及与当前条目相关的位置、用途、目标或提示词。','编辑、取消、移除或保存。',editor,settings);
 state(stale,'编辑期间配置已更新','原编辑内容与最新已保存的配置同时可查看。','核对其他修改后，选择如何继续编辑。',at('form','保存版本已变化。'),settings);
 state(saveError,'自定义配置保存失败','表单仍显示本次编辑，错误提示保留可复制的操作参考。','修订未变化时可再次使用保存；也可继续修改或取消编辑。',at('form','自定义界面设置暂时无法保存。'),settings);
 state(upgrade,'官方前端更新提醒','有个人改动，且上次核对的官方前端修订与当前不同。','查看差异、请 Agent 协助或稍后处理。',prompt);
 state(surface,'个人节点','用户保存的节点名称、说明和当前可走的连线。','选择连线、返回上一步或关闭。',node);
 state(links,'当前页面的个人连线','此处显示起点与当前界面匹配、已启用且引用可解析的个人连线。','选择一条连线，执行当前用户保存的动作。',edgeButton);
 state(pending,'正在核对自定义控件','按钮暂时显示处理中，主进程按用户配置的修订、控件标识及连线来源核对目标。','等待已选动作或查看配置变化提示。',guard);
 for(const v of owners.get('app.settings').variants.filter(v=>v.id!=='app.settings.resetting')){
  link(v.id,settings,'nav','自定义按钮','工作台设置可见。','查看当前用户的自定义界面配置。',open);
 }
 const settingsOwner=owners.get('app.settings');
 for(const button of ['搜索与命令','Ctrl+K']){
  const commandEdge=settingsOwner.edges.find(e=>e.kind==='nav'&&e.to==='app.commands'&&e.button===button);
  const entry=commandEdge.cases.find(c=>c.fromVariant==='app.settings');
  // The category navigation stays visible in variants added after reviseShell.
  commandEdge.cases=settingsOwner.variants.map(v=>({...entry,fromVariant:v.id}));
  for(const from of [settings,editing,stale,saveError])link(from,entry.toVariant,'nav',button,entry.when,entry.gain,entry.src);
 }
 for(const item of settingsOwner.edges.filter(e=>e.kind==='nav')){
  const destination=item.cases.find(c=>c.fromVariant==='app.settings')?.toVariant;
  if(destination?.startsWith('app.settings.'))link(settings,destination,'nav',item.button,'自定义设置分类可见。','切换设置分类，保留当前编辑草稿。',open);
 }
 link(settings,settings,'action','保存设置','此页还有常规设置草稿，保存成功。','更新常规工作台设置，个人前端配置仍按其自己的修订保存。',at('settings','async function save()'));
 const validation=settingsOwner.edges.find(e=>e.button==='保存设置'&&e.to==='app.settings');
 for(const c of validation.cases.filter(c=>c.fromVariant==='app.settings.appearance'&&c.toVariant.startsWith('app.settings.error.'))){
  link(settings,c.toVariant,'action','保存设置','工作台另有未保存的常规设置。'+c.when,c.gain,c.src);
 }
 for(const [label,marker] of [['添加按钮','custom-fsm-add-button'],['添加节点','custom-fsm-add-node'],['添加连线','custom-fsm-add-edge'],['编辑','custom-fsm-edit-']]){
  link(settings,editing,'action',label,'对应记录或新增入口可用。','打开对应表单，保留编辑开始时的修订。',at('form',marker));
 }
 link(editing,settings,'action','保存自定义配置','字段有效，保存回执与所编辑的用户配置修订匹配。','写入当前用户配置；工作台和同一用户的 Agent 读到同一修订。',save);
 link(editing,saveError,'action','保存自定义配置','保存请求失败，用户仍在编辑同一配置。','显示失败参考，保留本次编辑的字段。',at('form','自定义界面设置暂时无法保存。'));
 link(saveError,settings,'action','保存自定义配置','用户再次保存，当前个人修订仍匹配并收到保存回执。','写入同一标识的用户配置并显示保存成功。',save);
 link(editing,stale,'auto','收到较新的个人配置','另一编辑者先保存了修改。','保留手中的草稿并展示版本变化。',at('form','const changed='));
 link(stale,editing,'action','保留草稿并使用最新版本','已核对最新记录，用户选择继续编辑。','用当前修订继续编辑，保存仍需显式操作。',at('form','保留草稿并使用最新版本'));
 link(editing,settings,'close','取消编辑','编辑器可用。','放下本次编辑，回到已保存配置。',at('form','取消编辑'));
 link(editing,settings,'action','确认移除／恢复内置按钮','用户已确认目标，保存个人配置成功。','删除所选个人记录，内置覆盖可恢复默认；引用被移除节点的连线保留并标记待修复。',at('form','custom-fsm-confirm-remove'));
 link(settings,settings,'action','重试读取','初始读取失败或刷新失败，用户要求再读。','向主进程重读个人设置和当前可用的官方目录。',at('form','read(true)'));
 link(settings,settings,'action','确认已核对版本','有待核对的官方前端更新，用户确认当前版本。','记录新的个人基线，尚待修复的引用仍可查看。',review);
 link('app.shell',upgrade,'auto','官方前端修订变化','用户区有自定义记录；本次启动尚未提示该变更，且前景允许弹窗。','提示重新加载，保留个人设置和官方安装文件。',prompt);
 link(upgrade,settings,'nav','查看差异','升级提示可见。','打开自定义设置中的兼容情况。',at('app','custom-fsm-upgrade-differences'));
 link(upgrade,'app.return','close','稍后','升级提示可见。','返回先前界面，保留待核对的版本。',at('app','custom-fsm-upgrade-later'));
 for(const from of [settings,upgrade]){
  link(from,'chat.composer.draft','nav','请 Agent 协助修复','有个人设置需要核对，用户选择请 Agent 协助。','打开可编辑的修复请求草稿。',at('app','function requestCustomFsmRepair'));
 }
 for(const {id} of owners.get('app.shell').variants)link(id,pending,'action','点击自定义按钮',
  '当前可见的侧栏、图标栏或工作区顶部有已启用、可解析的个人按钮或内置覆盖。','核对当前修订和保存的绑定。',button);
 link(links,pending,'action','点击自定义连线','连线位于当前可见起点，且已启用、可解析。','核对起点、连线和当前修订。',edgeButton);
 link(pending,'app.return','auto','控件或来源已变化','点击后原界面离开，或绑定被他人修改、禁用或移除。','保留当前视图，按最新配置决定下一次操作。来源已离开时，迟到的成功和失败回执均不影响当前界面。',at('app','if(mounted.current&&sourceVisible())operationFailed(operation,error)'));
 link(pending,'app.return','auto','控件核对失败','核对请求失败时，原控件、页面、会话和当前弹窗仍对应本次操作。','留在原界面，显示当前自定义操作的报错编号和原因。',at('app','if(mounted.current&&sourceVisible())operationFailed(operation,error)'));
 link(pending,surface,'nav','打开自定义节点','目标是当前用户仍保存的自定义节点。','显示该节点及出边。',node);
 link(pending,'chat.composer.draft','nav','填入 Agent 草稿','按钮或连线配置了任务提示，且允许打开对应对话。','呈现或追加草稿，用户可修改并决定何时发送。',at('app','await openCustomFsmDraft(target.prompt)'));
 link(surface,links,'auto','显示当前节点的连线','此节点有已启用且引用可用的出边。','显示每条边的用户标签。',edgeButton);
 link(surface,surface,'nav','返回上一步','此前访问过另一个个人节点。','回到上一节点。',at('surface','data-testid="custom-fsm-back"'));
 link(surface,'app.return','close','关闭','个人节点弹窗可见。','返回工作台。',node);
 link(pending,'chat.select.new','nav','新对话','个人按钮或连线绑定到普通对话入口。','按正常的会话选择流程打开普通对话草稿；生成计算流程默认关闭。',at('app',"case 'new-conversation':"));
 const catalog=frontendFsmCatalog(new Set(owners.keys()));
 const modalActions=new Set(['settings','projects','software-updates','search','connect-compute','conversation-search']);
 for(const {id,action,label} of catalog.nodes){
  const handler=modalActions.has(action)?at('app',`case '${action}':`):at('app','if(await go(action))');
  link(pending,id,'nav',label,'个人控件的目标绑定为「'+label+'」，内置入口允许导航。','进入原界面，继续使用该功能的正常操作。',handler);
  const source=modalActions.has(action)?at('app',`fsmEdgesFor('${action}')`):at('app','fsmEdgesFor(section');
  const visible='用户有从此界面出发且当前可显示的个人连线。';
  const origins=id==='app.home'?owners.get(id).variants.map(v=>v.id):[id];
  for(const from of origins)link(from,links,'auto','显示当前页面的连线',visible,'显示匹配的连线入口。',source);
  if(id==='chat.history.list'){
   link('chat.history.archived',links,'auto','显示当前页面的连线',visible,'显示匹配的连线入口。',source);
   for(const from of ['chat.history.body','chat.history.searching','chat.history.searchResults','chat.history.searchError']){
    link(from,links,'auto','显示当前页面的连线','当前为工作台会话搜索弹窗中的正文模式。'+visible,'显示匹配的连线入口。',source);
   }
  }
 }
}
