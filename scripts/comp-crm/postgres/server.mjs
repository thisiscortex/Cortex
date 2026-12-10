import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const runtimeDir = process.env.COMP_CRM_POSTGRES_RUNTIME_DIR;
const dataDir = process.env.COMP_CRM_POSTGRES_DATA_DIR;
const password = process.env.COMP_CRM_POSTGRES_PASSWORD;
const port = Number(process.env.COMP_CRM_POSTGRES_PORT);

if (!runtimeDir || !dataDir || !password || !Number.isSafeInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Managed CRM Postgres environment is incomplete.');
}

const entry = path.join(runtimeDir, 'node_modules', 'embedded-postgres', 'dist', 'index.js');
const { default: EmbeddedPostgres } = await import(pathToFileURL(entry).href);
const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password,
  port,
  persistent: true,
  authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1', '-k', dataDir],
  onLog: (message) => process.stdout.write(String(message)),
  onError: (error) => process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`),
});

if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) await postgres.initialise();
await postgres.start();

const client = postgres.getPgClient('postgres', '127.0.0.1');
await client.connect();
const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', ['crm']);
if (existing.rowCount === 0) await client.query('CREATE DATABASE crm');
await client.end();
process.stdout.write('Cortex managed Postgres is ready.\n');

let stopping = false;
const stop = async (code) => {
  if (stopping) return;
  stopping = true;
  try { await postgres.stop(); } finally { process.exit(code); }
};
process.once('SIGTERM', () => { void stop(0); });
process.once('SIGINT', () => { void stop(130); });
await new Promise(() => {});
