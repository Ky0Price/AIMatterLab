export const commandTimeoutMs = 30000;
export const commandCaptureLimit = 1024 * 1024;
export const commandDisplayLimit = 32768;
export const commandStages = new Map([
 ['ssh_command_preflight_timeout','connection_check'], ['ssh_command_timeout','command_execution'],
 ['ssh_command_output_limit','output_limit'], ['ssh_command_channel_exit','channel_exit'],
 ['ssh_command_receipt_invalid','completion_receipt'], ['ssh_command_confinement_unconfirmed','confinement_receipt'],
 ['ssh_command_postcheck_timeout','connection_recheck'], ['ssh_command_transport_unconfirmed','broker_response'],
 ['ssh_workspace_unconfirmed','legacy_receipt'], ['ssh_exec_unavailable','channel_open'],
]);
