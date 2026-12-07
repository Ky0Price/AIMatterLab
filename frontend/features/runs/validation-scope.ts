import type {Run} from '../../../contracts/dto/runs';

const legacyScope='serialized bias ABI and sampled finite differences; target-engine and restart parity require run evidence';

export function hasLegacyAotiValidationScope({parameters,validation}:Pick<Run,'parameters'|'validation'>){
 const bias=parameters?.bias_file;
 return typeof bias==='string'&&bias.endsWith('.pt2')&&validation?.scope===legacyScope&&
  validation.status==='passed'&&validation.artifact_status==='passed'&&
  validation.scientific_status==='not_run'&&validation.derivatives===null;
}
