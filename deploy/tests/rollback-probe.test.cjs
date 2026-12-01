const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  cpSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const esbuild = require('esbuild');

const root = resolve(__dirname, '../..');
const probeFile = join(root, 'deploy', 'rollback-probe.cjs');
const probe = readFileSync(probeFile);

async function freePort() {
  const server = createServer();
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return String(port);
}

test('rehearses a real SQLite migration and rollback without losing later WAL writes', async (t) => {
  const tempRoot = realpathSync(tmpdir());
  const temp = mkdtempSync(join(tempRoot, 'todocontrole-probe-'));
  assert.equal(dirname(realpathSync(temp)), tempRoot);
  t.after(() => rmSync(temp, { recursive: true, force: true }));

  const old = join(temp, 'previous');
  const next = join(temp, 'candidate');
  const migrations = join(old, 'drizzle');
  const liveFile = join(temp, 'active.db');
  const scratchFile = join(temp, 'snapshot.db');
  const nodeEnv = { ...process.env, NODE_PATH: join(root, 'node_modules') };
  esbuild.buildSync({
    entryPoints: ['apps/api/src/server.ts', 'apps/api/src/db/migrate.ts'],
    absWorkingDir: root,
    outdir: join(old, 'build'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    external: ['better-sqlite3'],
    banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  });
  writeFileSync(join(old, 'package.json'), '{"type":"module"}');
  cpSync(join(root, 'apps/api/drizzle'), migrations, { recursive: true });
  cpSync(old, next, { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(old, 'node_modules'), 'junction');
  symlinkSync(join(root, 'node_modules'), join(next, 'node_modules'), 'junction');

  const journalFile = join(next, 'drizzle/meta/_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  const lastMigration = journal.entries.at(-1);
  journal.entries.push({
    ...lastMigration,
    idx: lastMigration.idx + 1,
    when: lastMigration.when + 1,
    tag: 'rollback_probe_test',
  });
  writeFileSync(journalFile, JSON.stringify(journal));
  writeFileSync(
    join(next, 'drizzle/rollback_probe_test.sql'),
    'ALTER TABLE accounts ADD COLUMN rollback_probe_test TEXT;',
  );

  const init = spawnSync(process.execPath, ['build/db/migrate.js'], {
    cwd: old,
    env: {
      ...nodeEnv,
      DATABASE_PATH: liveFile,
      MIGRATIONS_DIR: migrations,
      AUTH_PASSWORD_HASH: 'synthetic',
    },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(init.status, 0, init.stderr || init.error);
  const live = new Database(liveFile);
  try {
    live.pragma('wal_autocheckpoint = 0');
    live.exec('CREATE TABLE fixture_writes (name TEXT NOT NULL)');
    live.prepare('INSERT INTO fixture_writes VALUES (?)').run('before snapshot');

    const runProbe = (cwd, phase, ...args) =>
      spawnSync(process.execPath, ['-', phase, ...args], {
        cwd,
        input: probe,
        env: nodeEnv,
        encoding: 'utf8',
        timeout: 15_000,
      });
    const snapshot = runProbe(old, 'snapshot', liveFile, scratchFile);
    assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.error);
    live.prepare('INSERT INTO fixture_writes VALUES (?)').run('after snapshot');

    nodeEnv.PROBE_PORT = await freePort();
    const candidate = runProbe(next, 'candidate', scratchFile, 'test-owner', '5');
    assert.equal(candidate.status, 0, candidate.stderr || candidate.error);
    const previous = runProbe(old, 'previous', scratchFile, 'test-owner', '5');
    assert.equal(previous.status, 0, previous.stderr || previous.error);

    const scratch = new Database(scratchFile, { readonly: true });
    try {
      const writes = 'SELECT name FROM fixture_writes ORDER BY rowid';
      assert.deepEqual(scratch.prepare(writes).pluck().all(), ['before snapshot']);
      assert.deepEqual(live.prepare(writes).pluck().all(), ['before snapshot', 'after snapshot']);
      assert.equal(scratch.prepare('SELECT rollback_probe_test FROM accounts').get().rollback_probe_test, null);
      assert.equal(live.prepare('SELECT count(*) AS total FROM accounts').get().total, 0);
    } finally {
      scratch.close();
    }

    const missingWrite = runProbe(old, 'previous', scratchFile, 'another-owner', '5');
    assert.equal(missingWrite.status, 1, missingWrite.stderr || missingWrite.error);
    assert.match(missingWrite.stderr, /imagem anterior não leu a gravação/);
  } finally {
    live.close();
  }
});
