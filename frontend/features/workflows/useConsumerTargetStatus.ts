import {useEffect, useMemo, useState} from 'react';
import {consumerTargetApi} from '../../api/consumer-stage-client';

type ConsumerTargetTask = {
 id: string;
 provider?: string;
 threadId?: string;
 parameterRevision?: number;
 updatedAt?: number;
 deployment?: {revision?: number};
 parameters?: {engine?: string};
};

export function useConsumerTargetStatus(task: ConsumerTargetTask, worker: boolean, nonce = 0) {
 const {id: taskId, provider, threadId, parameterRevision, updatedAt} = task;
 const deploymentRevision = task.deployment?.revision;
 const engine = task.parameters?.engine;
 const enabled = worker && (engine === 'bias.validate' || engine === 'gpumd.sampling');
 const scope = useMemo(() => ({taskId, parameterRevision, deploymentRevision, enabled}),
  [taskId, provider, threadId, parameterRevision, deploymentRevision, updatedAt, engine, enabled, nonce]);
 const [confirmed, setConfirmed] = useState<typeof scope | null>(null);

 useEffect(() => {
  if (!scope.enabled) return;
  let current = true;
  void consumerTargetApi.status({taskId: scope.taskId}).then(reply => {
   if (current && reply?.status === 'current' && reply.taskId === scope.taskId &&
       reply.parameterRevision === scope.parameterRevision && reply.deploymentRevision === scope.deploymentRevision) {
    setConfirmed(scope);
   }
  }).catch(() => {});
  return () => { current = false; };
 }, [scope]);

 // A new render must hide a previous scope's confirmation before effects run.
 return scope.enabled && confirmed === scope;
}
