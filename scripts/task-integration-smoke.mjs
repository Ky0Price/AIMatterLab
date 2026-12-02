// The task handoff uses the same isolated production desktop and worker as acceptance.
process.argv.push('--draft-only');
await import('./studio-acceptance.mjs');
