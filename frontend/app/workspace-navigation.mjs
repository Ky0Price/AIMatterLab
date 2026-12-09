// The former directory page is now part of the workspace. Normalize saved and
// incoming destinations without discarding tool details or other workspaces.
export function workspaceSection(section){
 return !section||section==='tools'?'home':section;
}

export function workspaceModule(section,engine=''){
 section=workspaceSection(section);
 if(section.startsWith('tool:'))return section.slice(5);
 if(section.startsWith('task:'))return engine==='gpumd.neb'?'neb':engine.startsWith('pydyn.')||engine.startsWith('gpumd.')?'md':engine.startsWith('hotpp.')||engine.startsWith('nep.')?'training':engine.startsWith('pygas.')||engine==='bias.validate'?'pygas':'queue';
 if(section.startsWith('agent-task:')||section.startsWith('workflow:')||section.startsWith('plan:'))return 'workflow';
 if(section==='editor')return 'code';if(section==='ssh'||section==='environments'||section==='compute-resources')return 'resources';if(section==='runs'||section.startsWith('cluster-run:')||section.startsWith('deployment'))return 'queue';
 return section==='home'?'home':section==='skills'?'skills':section==='relations'?'workflow':section;
}

// Highlight a destination from the displayed page, including detail pages.
export function primaryDestination(section){
 if(section==='compute-resources')return section;
 if(section==='runs'||section.startsWith('task:')||section.startsWith('cluster-run:'))return 'runs';
 return 'home';
}
