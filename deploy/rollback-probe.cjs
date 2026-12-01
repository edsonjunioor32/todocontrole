const { spawn } = require('node:child_process');
const { randomBytes, randomUUID, scryptSync } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const Database = require('better-sqlite3');

const [phase, databasePath, argument, healthTimeout = '60'] = process.argv.slice(2);
const port = process.env.PROBE_PORT || '8095';

function checkIntegrity(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error('integrity_check falhou');
    }
  } finally {
    db.close();
  }
}

async function request(path, options) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...options,
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`${path} retornou HTTP ${response.status}`);
  return response.json();
}

async function run() {
  if (phase === 'snapshot') {
    const source = new Database(databasePath, { readonly: true, fileMustExist: true });
    try {
      await source.backup(argument);
    } finally {
      source.close();
    }
    checkIntegrity(argument);
    return;
  }

  const password = randomBytes(24).toString('hex');
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  const server = spawn(process.execPath, ['build/server.js'], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: port,
      MIGRATIONS_DIR: './drizzle',
      DATABASE_PATH: databasePath,
      OWNER_ID: argument,
      AUTH_PASSWORD_HASH: `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`,
      CRON_ENABLED: 'false',
    },
  });
  const stopped = new Promise((resolve) => server.once('close', resolve));
  try {
    const deadline = Date.now() + Number(healthTimeout) * 1000;
    let healthy = false;
    while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) {
      const result = await request('/health').catch(() => null);
      if (result?.status === 'ok') {
        healthy = true;
        break;
      }
      await delay(250);
    }
    if (!healthy) throw new Error('API não iniciou com a cópia do banco');

    const login = await request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const headers = { authorization: `Bearer ${login.data.token}` };
    await request('/api/transactions', { headers });
    const name = 'Conta do ensaio de rollback';
    if (phase === 'candidate') {
      await request('/api/accounts', {
        method: 'POST',
        headers: {
          ...headers,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ name, type: 'checking', openingBalanceCents: 123 }),
      });
    } else {
      const { data } = await request('/api/accounts', { headers });
      if (!data.some((row) => row.name === name && row.openingBalanceCents === 123)) {
        throw new Error('imagem anterior não leu a gravação da candidata');
      }
    }
  } finally {
    server.kill();
    await stopped;
  }
  checkIntegrity(databasePath);
}

run().catch((error) => {
  console.error(`[ensaio de rollback, ${phase}] ${error.message}`);
  process.exitCode = 1;
});
