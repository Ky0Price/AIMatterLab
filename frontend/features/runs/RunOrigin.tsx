import {t} from '../../ui/i18n';

/** Classify the worker's persisted owner, including records written before this label existed. */
export default function RunOrigin({run}:{run:{studio_workflow_binding?:{schema_version:number};managed_child?:unknown}}){
 const binding=run.studio_workflow_binding;
 let label='独立作业';
 if(binding?.schema_version===2)label='计算流程图作业';
 else if(binding?.schema_version===1)label='工具工作流作业';
 else if(binding)label='工作流作业（来源版本未识别）';
 else if(run.managed_child)label='定时计划子作业';
 return <span data-testid="run-origin">{t(label)}</span>;
}
