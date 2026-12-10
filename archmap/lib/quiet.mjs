/**
 * node:sqlite prints an ExperimentalWarning the moment it is loaded, which puts
 * noise in front of the CLI's own output. Reading an index read-only is a safe
 * use of it, so that one warning is dropped and every other warning is printed
 * exactly as Node would have.
 *
 * This must be imported before anything that pulls in node:sqlite — ESM
 * evaluates dependencies in source order, so it sits first in cli.mjs.
 */
process.removeAllListeners('warning');

process.on('warning', (warning) => {
  if (warning.name === 'ExperimentalWarning' && warning.message.includes('SQLite')) return;
  console.error(`(node:${process.pid}) ${warning.name}: ${warning.message}`);
  if (warning.stack) console.error(warning.stack.split('\n').slice(1).join('\n'));
});
