import { loadEnv } from '../env.ts';
import { openDatabase } from './client.ts';

const env = loadEnv();
const { sqlite } = openDatabase(env.DATABASE_PATH);
sqlite.close();
process.stdout.write(`Migrações aplicadas em ${env.DATABASE_PATH}\n`);
