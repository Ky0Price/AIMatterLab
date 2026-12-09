/** Pure cross-process contracts. Runtime and renderer state belong to their owners. */

export interface Artifact {id:string;name:string;path:string;kind:string;sha256:string;size:number;metadata?:Record<string,unknown>}

export interface AssetOption{id:string;name:string;path:string;sha256:string|null;kind:string;hash_status?:string}

export interface CompositionAssetImportResult{taskId:string;cancelled:boolean;asset?:AssetOption;assets?:AssetOption[];receipt?:{kind:'human_native_dialog';sha256:string;size:number}}

export interface MagusClusterFrame {run:string;name:string;sha256:string;models:{calculator:string;model:string;sha256:string}[];structure:{frames:number;frame:number;n_atoms:number;positions:number[][];symbols:string[];cell:number[][];pbc:boolean[];fixed_scaled_axes?:boolean[][];energy_eV?:number;max_force_eV_A?:number}}

export interface ClusterDownloadRequest{project_id:string;cluster_id:string;relative:string;root_index:number;expected_sha256?:string}
export interface ClusterDownloadReceipt{path:string;bytes:number;sha256:string}

export interface ConversationClusterFileRef {conversationId:string;cluster_id:string;profile_version:number;relative:string;root_index:number}
export interface ClusterFilePreview {relative:string;exists:boolean;entries?:{name:string;directory:boolean;symlink:boolean;size:number}[];base64?:string;sha256?:string;size?:number;truncated?:boolean}
