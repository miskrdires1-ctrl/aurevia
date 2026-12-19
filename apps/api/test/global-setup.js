// Starts a throw-away embedded PostgreSQL instance on its own port/data dir and
// applies migrations + seed against it. Runs once per e2e test run.
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { TEST_DB, TEST_ENV } = require('./env');

module.exports = async () => {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const root = path.resolve(__dirname, '..');
  const dataDir = path.join(root, '.pgdata-test');
  fs.rmSync(dataDir, { recursive: true, force: true });

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port: TEST_DB.port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase(TEST_DB.database);
  globalThis.__AUREVIA_TEST_PG__ = pg;

  const env = { ...process.env, NODE_ENV: 'test', ...TEST_ENV };
  execSync('npx prisma migrate deploy', { cwd: root, env, stdio: 'inherit' });
  execSync('npx ts-node --transpile-only prisma/seed.ts', { cwd: root, env, stdio: 'inherit' });
};
