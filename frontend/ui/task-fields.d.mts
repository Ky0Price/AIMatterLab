import {type TaskField} from "../../contracts/workflows/task-fields.mjs";
type FieldTiers={primary:TaskField[];advanced:TaskField[]};
export function partitionFields(fields:TaskField[]):FieldTiers;
export function moduleFields(fields:TaskField[]):FieldTiers;
