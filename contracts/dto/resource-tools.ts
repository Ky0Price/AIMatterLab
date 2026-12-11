export type ResourceToolRoute = 'fresh' | 'existing' | 'custom';
export type ResourceToolFormat = string;
export interface ResourceToolPort {filename:string;format:ResourceToolFormat}
export interface ResourceToolCitation {url:string;title?:string;version?:string}
export interface ResourceToolPackage {
 kind:'archive'|'binary';
 url?:string;
 sha256:string;
 filename:string;
 executable:string;
}
export type ResourceToolSource = ResourceToolPackage |
 {kind:'installed';executable:string;sha256?:string} |
 {kind:'git';url:string;commit:string;executable:string};
export interface ResourceToolResources {cpus?:number;gpus?:number;memory_mb?:number;qos?:string}
export interface ResourceToolOutputCheck {sha256?:string;contains?:string;json_keys?:string[];min_bytes?:number}
export interface ResourceToolBuild {steps:{command:string;args:string[];cwd?:string}[];max_seconds:number}
export interface ResourceToolParameterSpec {
 type:'string'|'boolean'|'integer'|'number';
 required:boolean;
 default?:string|number|boolean;
}
export interface ResourceToolManifest {
 id:string;
 name:string;
 version:string;
 description?:string;
 source:ResourceToolSource;
 citations?:ResourceToolCitation[];
 interpreter?:'bash'|'python';
 argv:string[];
 dependencies?:string[];
 support_files?:string[];
 build?:ResourceToolBuild;
 parameters?:Record<string,string|number|boolean>;
 parameter_specs?:Record<string,ResourceToolParameterSpec>;
 inputs:Record<string,ResourceToolPort>;
 outputs:Record<string,ResourceToolPort>;
 test:{inputs:Record<string,{path:string}|{text:string}>;outputs?:Record<string,ResourceToolOutputCheck>;parameters?:Record<string,string|number|boolean>;max_seconds:number;resources?:ResourceToolResources};
 git_bootstrap?:ResourceToolPackage;
}
export interface ResourceToolRef {resource_id:string;profile_version?:number;workspace_id?:string}
export interface ResourceToolSourcePick {kind:'program'|'manual';name:string;size:number;sha256:string;text?:string;truncated?:boolean;local_source?:string}
export interface ResourceToolSetupRef extends ResourceToolRef {setup_id:string}
export interface ResourceToolReview extends ResourceToolSetupRef {revision:number;plan_sha256:string}
export interface ResourceToolFileRequest extends ResourceToolSetupRef {revision:number}
export interface ResourceToolCandidate {
 id:string;
 path:string;
 sha256:string;
 tool:string;
 scheduler:'slurm'|'lsf'|'direct';
 environment:string[];
 evidence:string[];
 count:number;
 examples:string[];
}
export interface ResourceToolDiscovery {directory:string;candidates:ResourceToolCandidate[];truncated:boolean}
export interface ResourceToolPlan extends ResourceToolRef {
 request_id:string;
 route:ResourceToolRoute;
 manifest:ResourceToolManifest;
 environment_id:string;
 cluster_id:string;
 queue_target_id?:string;
 paid_conditions?:string;
 candidate?:Pick<ResourceToolCandidate,'path'|'sha256'>;
 prior_run_id?:string;
 local_source?:string;
}
export interface ResourceToolTarget {
 cluster_id:string;
 environment_id:string;
 queue_target_id?:string;
 usage_class?:'paid';
 limits?:{cpus:number;gpus:number;memory_mb:number;max_seconds:number};
 account?:string|null;
 queue:string;
 scheduler:'slurm'|'lsf';
}
export interface ResourceToolOnboarding {
 package_id:string;
 package_version:string;
 manifest_sha256:string;
 source_commit:string;
 function_id:string;
 reference_test_case_id:string;
 entrypoint:string;
 support:Record<string,string>;
 entrypoint_git_object?:string;
 support_git_objects?:Record<string,string>;
 parameter_specs?:Record<string,ResourceToolParameterSpec>;
}
export interface ResourceToolSetup {
 id:string;
 resource_id:string;
 workspace_id:string;
 route:ResourceToolRoute;
 status:'planned'|'acquiring'|'desktop_fallback'|'needs_file'|'testing'|'active'|'failed'|'unknown';
 stage:'review'|'cluster_download'|'desktop_download'|'transfer'|'verify'|'git'|'build'|'test'|'active';
 revision:number;
 plan_sha256:string;
 manifest:ResourceToolManifest;
 onboarding?:ResourceToolOnboarding;
 target:ResourceToolTarget & {project_id:string};
 install_root:string;
 magus_programs?:Record<string,{path:string;sha256:string;size:number;deepmd?:import('./runs').MagusDeepmdCatalog}>;
 magus_trainer?:{path:string;sha256:string;size:number};
 magus_qe?:{path:string;sha256:string;size:number};
 activity:{stage:string;status:'passed'|'failed'|'pending'|'reused';message:string}[];
 build?:{run_id:string;job_id?:string;status:string;directory?:string};
 test?:{run_id:string;job_id?:string;status:string;directory?:string;reused?:boolean;onboarding?:ResourceToolOnboarding;outputs?:Record<string,{sha256:string;size:number;checks:Record<string,'passed'|'failed'>}>};
 activation_id?:string;
 skill?:{name:string;sha256:string;path?:string;body?:string;status:'saved'|'available';error?:string};
 supply?:'package'|'git';
 message?:string;
 cancelled?:boolean;
}
export interface ResourceToolScheduler {id:string;name:string;scheduler:'slurm'|'lsf';queue?:string;queue_targets:boolean}
export type MagusFixedModelRuntime={calculator:'chgnet'|'mattersim-noselect';device:'cpu'|'cuda';mode:'scf'|'relax';version:string;torch:string;ase:string;implementation_sha256:string;model_version?:string;checkpoint?:string;sha256?:string;pymatgen?:string};
export type MagusLammpsBinding={pair_style:'lj/cut'|'eam/alloy';version:string;program:string;program_sha256:string;libraries_sha256:string};
export interface MagusDftbBinding {release:string;program:string;program_sha256:string;libraries_sha256:string;ase:string;numpy:string;ase_driver_sha256:string}
export interface MagusKimBinding {model:{id:string;path:string;sha256:string};driver:{id:string;path:string;sha256:string};api_version:string;api_path:string;kimpy:string;ase:string;implementation_sha256:string}
export interface MagusJobChoice extends ResourceToolTarget {project_id:string;magus_dftb?:MagusDftbBinding;magus_kim?:MagusKimBinding;magus_lammps?:MagusLammpsBinding;project_name:string;recipe_id:string;activation_id:string;max_seconds:number|null;required_gpus?:number;magus_phase?:{ase:string;numpy:string;scipy:string;pandas:string;spglib:string;matplotlib:string;pillow:string;plotly:string|null};magus_fixed_model?:MagusFixedModelRuntime;magus_programs?:ResourceToolSetup['magus_programs'];magus_ani?:{model:string;torchani:string;torch:string;ase:string;resource_sha256:string;implementation_sha256:string;file_count:number};magus_molecular?:{ase:string;gensym:string;spglib:string;networkx:string;scipy:string;sha256:string};magus_layer?:{ase:string;spglib:string;gensym:string;sha256:string};magus_binary_hull?:{ase:string;scipy:string;numpy:string;sha256:string};magus_xtb?:{version:string;api_version:string;sha256:string;native_sha256:string;libxtb_sha256:string};magus_tblite?:{version:string;api_version:string;sha256:string;native_sha256:string};magus_qe?:ResourceToolSetup['magus_qe'];magus_trainer?:ResourceToolSetup['magus_trainer']}
export interface MagusJobDraft extends ResourceToolRef {input_manifest?:string;authored_files?:Record<string,string>;activation_id:string;project_id:string;cluster_id:string;environment_id:string;request_id:string;inputs:Record<string,string>;parameters:Record<string,string|number|boolean>;resources:{cpus:number;gpus:number;memory_mb:number};max_seconds:number|null;name:string}
export interface ResourceToolSummary {name:string;version:string;status:ResourceToolSetup['status'];stage:ResourceToolSetup['stage']}
export interface ResourceToolInstallation {
 id:string;name:string;version:string;engine:string;activation_id:string;target:ResourceToolTarget;
 inputs:ResourceToolManifest['inputs'];outputs:ResourceToolManifest['outputs'];
 parameters:Record<string,{type:'integer'|'number'|'string'|'boolean';required:boolean}>;
 verification:{scope:'minimal_scheduler_test';status:'passed';environment_sha256:string};
}
export interface ResourceToolLibrary {installations?:ResourceToolInstallation[];summaries?:ResourceToolSummary[];workspace_id?:string;magus_recent?:{id:string;name:string;status:string;project_id:string;created_at:number}[];magus_jobs?:MagusJobChoice[];magus_recipes?:ResourceToolManifest[];magus_authored_input?:boolean;magus_native_inline?:boolean;setups:ResourceToolSetup[];targets:ResourceToolTarget[];schedulers?:ResourceToolScheduler[];workfile_root?:string}
