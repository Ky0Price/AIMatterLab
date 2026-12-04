import {exerciseFault} from './fault-condition.mjs';
import {faultOpsResources} from './fault-ops-resources.mjs';
import {faultOpsChooser} from './fault-ops-chooser.mjs';
import {faultOpsAuth} from './fault-ops-auth.mjs';
import {faultOpsCluster} from './fault-ops-cluster.mjs';

export async function faultOpsCases(options) {
 for(const scenarios of [faultOpsResources,faultOpsChooser,faultOpsAuth,faultOpsCluster])await scenarios({...options,edge:exerciseFault});
}
