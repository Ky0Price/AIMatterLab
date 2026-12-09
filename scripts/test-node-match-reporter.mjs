// With process isolation, Node may count a successful test file that ran zero
// matching cases as one synthetic pass in the global summary. Per-file
// test:summary counts are emitted by each child before this wrapping and do
// not count suites. Do not inspect case names, file names or arbitrary output.
export default async function* matchReporter(source) {
  let sawFileCounts = false, matched = false, overallSuccess;
  for await (const {type, data} of source) {
    if (type !== 'test:summary') continue;
    if (data.file === undefined) overallSuccess = data.success;
    else if (Number.isSafeInteger(data.counts?.tests)) {
      sawFileCounts = true;
      matched ||= data.counts.tests > 0;
    }
  }
  if (process.exitCode || overallSuccess === false || (overallSuccess === true && matched)) return;
  process.exitCode = 1;
  yield overallSuccess === true && sawFileCounts
    ? 'Node tests: not_run (no_tests_matched); --test-name-pattern matched no test cases.\n'
    : 'Node tests: not_run (test_counts_unavailable); missing Node test-summary counts; cannot verify --test-name-pattern.\n';
}
