import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8095),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_PATH: z.string().default('./data/todocontrole.db'),
  OWNER_ID: z.string().min(1).default('owner'),
  /** Hash scrypt gerado por `npm run hash-password -w @todocontrole/api`. */
  AUTH_PASSWORD_HASH: z.string().min(1),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  CORS_ORIGINS: z.string().default('https://edsonjunioor32.github.io,http://localhost:5173'),
  TRUST_PROXY: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16).optional(),
  LLM_BASE_URL: z.string().url().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().default(3000),
  CRON_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /** MCP remoto em /mcp; nasce desligado e só liga com MCP_ENABLED=true. */
  MCP_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // Variáveis vazias (`KEY=` no .env) contam como ausentes, para valerem os defaults.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Variáveis de ambiente inválidas: ${fields}`);
  }
  return parsed.data;
}
