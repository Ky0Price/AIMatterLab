import {captureState} from './capture.mjs';

// Each selector identifies rendered content specific to a view. Closed details,
// other panes behind a modal and offscreen/clipped elements provide no sample.
const views = [
  ['chat.history.recovery','[data-testid="conversation-recovery"]'],
  ['work.task_file','[data-testid="task-input-preview"] pre'],
  ['work.roadmap','[data-testid="workflow-roadmap"][data-roadmap-size="expanded"] .roadmap-canvas'],
  ['work.roadmap_compact','[data-testid="workflow-roadmap"][data-roadmap-size="compact"] .roadmap-canvas'],
  ['work.roadmap_node','body:not(:has([data-testid="roadmap-invocation-editor"])) .roadmap-node-detail .roadmap-detail-heading'],
  ['work.roadmap_edit','.roadmap-step-editor'],
  ['work.roadmap_exec','[data-testid="roadmap-execution"][open] [data-testid="roadmap-preview"]'],
  ['work.roadmap_snapshot','[data-testid="roadmap-execution"] [aria-label="执行快照"]'],
  ['work.task_primary',':is([data-testid="roadmap-invocation-editor"], .visual-step-body:not([hidden])) > :is([data-tier="1"], .parameter-fields)'],
  ['work.task_secondary',':is([data-testid="roadmap-invocation-editor"], .visual-step-body:not([hidden])) > .advanced-field-group[open] > summary'],
  ['work.task_group','.invocation-group-primary'],
  ['work.task_group_members','.invocation-group-members[open] [data-group-member] > strong'],
  ['work.task_native_unconfirmed','[data-testid="recheck-native-draft"]'],
  ['work.roadmap_receipt','.roadmap-receipt .roadmap-step-receipt'],
  ['work.roadmap_receipt.originalRun','[data-testid="original-roadmap-run"] > .page-heading'],
  ['work.workspace','[data-testid="workspace-choice"] .workspace-summary'],
  ['work.group_steps','[data-testid="tool-workflow-execution"] .tool-flow-step h5'],
  ['work.group_review','[data-testid="tool-step-review"][open] dl'],
  ['work.group_steps.trackingInterrupted','[data-testid="tool-workflow-tracking-interrupted"]'],
  ['work.deploy','[data-testid="deployment-page"] .deployment-settings .form-row'],
  ['work.deploy_context','[data-testid="deployment-context-state"]'],
  ['work.deploy_preview','[data-testid="deployment-page"] .snapshot-input-identity'],
  ['work.deploy_receipt','[data-testid="deployment-active-attempt"]'],
  ['work.target_review','[data-testid="consumer-target-inspect"]'],
  ['work.local_review','[data-testid="local-review-inspect"]'],
  ['work.local_receipt','[data-testid="local-deployment-authority"]'],
  ['work.native_stage','[data-testid="stage-inspect"]'],
  ['work.consumer','[data-testid="consumer-stage-inspect"]'],
  ['work.consumer_preview','[data-testid="consumer-stage-proposal"]'],
  ['work.review','[data-testid="task-review"] .review-execute'],
  ['work.review_uncertain','.notice-surface:has-text("执行反馈中断；保留原修订任务")'],
  ['work.schedules','[data-testid="managed-schedule-record"]'],
  ['work.run_structure','.run-tab-panel .structure-legend'],
  ['work.run_resume','[role="dialog"]:has-text("从实际 checkpoint 创建续算")'],
  ['work.run_resume_repair','[role="dialog"]:has-text("清除损坏的本地续算记录")'],
  ['work.editor','.editor-workspace .monaco-editor'],
  ['work.asset_build','.structure-builder .asset-fields'],
  ['work.ase_building','.structure-builder [data-testid="loading-feedback"]'],
  ['work.ase_observation','.structure-builder .aml-error-state'],
  ['work.ase_ready','.structure-builder .structure-result-summary'],
  ['work.pygas_settings','[data-testid="pygas-global-settings"] .pg-settings-basic input'],
  ['work.cv','[data-testid="custom-cv-workbench"]>header'],
  ['work.cv_code','.ccv-code[open] pre'],
  ['work.cv_numeric','.ccv-numerical .ccv-check-summary'],
  ['work.pygas_empty','[data-testid="initialize-empty-composition"]'],
  ['work.task_run_observation','[data-testid="workflow-run-history"] .run-version-heading'],
];

export async function captureTaskViews(page,name) {
  if (process.env.STUDIO_FSM_CAPTURE!=='1'||process.env.STUDIO_FSM_TASK_VIEWS!=='1') return;
  for (const [variant,selector] of views) {
    const found=page.locator(selector+':visible').first();
    if (!await found.count()) continue;
    const exposed=await found.evaluate(async element=>{
      const modal=document.querySelector('[role="dialog"][aria-modal="true"]');
      if (modal&&!modal.contains(element)) return false;
      element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const {left,top,right,bottom}=element.getBoundingClientRect();
      const x=(Math.max(0,left)+Math.min(innerWidth,right))/2, y=(Math.max(0,top)+Math.min(innerHeight,bottom))/2;
      const hit=document.elementFromPoint(x,y);
      return Boolean(hit&&element.contains(hit));
    });
    if (exposed) await captureState(page,variant,'场景已完成其交互断言，窗口内可见该区域。');
  }
}
