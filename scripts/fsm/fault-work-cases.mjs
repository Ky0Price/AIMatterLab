import {workAssetFaults} from './fault-work-assets.mjs';
import {workDraftFaults} from './fault-work-drafts.mjs';
import {workTaskFaults} from './fault-work-tasks.mjs';
import {workDeploymentFaults} from './fault-work-deployment.mjs';
import {workRunFaults} from './fault-work-runs.mjs';
import {workCompositionFaults} from './fault-work-composition.mjs';
import {workToolGroupFaults} from './fault-work-tool-groups.mjs';
import {workAppFaults} from './fault-work-app.mjs';

export async function faultWorkCases(options){
 await workAssetFaults(options);
 await workDraftFaults(options);
 await workTaskFaults(options);
 await workDeploymentFaults(options);
 await workRunFaults(options);
 await workCompositionFaults(options);
 await workToolGroupFaults(options);
 await workAppFaults(options);
}
