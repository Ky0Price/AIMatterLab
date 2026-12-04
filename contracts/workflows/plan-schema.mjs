// Minimal persisted-plan validation schema; presentation lives in frontend.
function schema(id, steps, optional = []) {
  return {
    id,
    steps: steps.map(step => ({id: step, required: !optional.includes(step)})),
  };
}

export const taskSchemas = [
  schema('magus-structures', ['generate', 'calculate', 'assets']),
  schema('sampling', ['model', 'learning', 'structure', 'md', 'bias', 'assets', 'analysis'], ['learning', 'analysis']),
  schema('md', ['model', 'learning', 'structure', 'md', 'submit', 'assets'], ['learning']),
  schema('training', ['dataset', 'train', 'evaluate', 'export', 'submit', 'assets']),
  schema('learning', ['model', 'structure', 'explore', 'select', 'dft', 'retrain', 'submit', 'assets']),
  schema('analysis', ['input', 'method', 'preview', 'submit', 'assets'], ['preview']),
  schema('neb', ['model', 'endpoints', 'neb', 'assets']),
  schema('request', ['input', 'target', 'process', 'submit', 'assets']),
];
