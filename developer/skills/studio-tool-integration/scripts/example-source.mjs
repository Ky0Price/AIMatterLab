import {execFileSync} from 'node:child_process';

/** Pin only the named files of a newly created example repository. */
export function commitExampleSource(directory, files, message) {
  const nullFile = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith('GIT_') && key !== 'NODE_OPTIONS'));
  Object.assign(env, {GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:nullFile, GIT_TERMINAL_PROMPT:'0'});
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=' + nullFile, '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false',
    '-c', 'user.name=AIMatterLab reference example', '-c', 'user.email=reference@example.invalid',
    '-C', directory, ...args,
  ], {env, encoding:'utf8', stdio:['ignore','pipe','pipe'], windowsHide:true, timeout:30000});
  git('init', '--template=', '--initial-branch=main');
  git('add', '--', ...files);
  git('commit', '-m', message);
  return git('rev-parse', 'HEAD').trim();
}
