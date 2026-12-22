import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ulid } from 'ulid';
import type { DB } from '../db/client.ts';
import { auditLog } from '../db/schema.ts';

export const newId = (): string => ulid();
export const nowIso = (): string => new Date().toISOString();

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Comparação em tempo constante (hash antes para igualar tamanhos). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export type Actor = 'web' | 'bot' | 'cron' | `mcp:${string}`;

export function audit(
  db: Pick<DB, 'insert'>,
  ownerId: string,
  actor: Actor,
  entity: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
): void {
  db.insert(auditLog)
    .values({
      id: newId(),
      ownerId,
      actor,
      entity,
      entityId,
      action,
      beforeJson: before === undefined ? null : JSON.stringify(before),
      afterJson: after === undefined ? null : JSON.stringify(after),
    })
    .run();
}

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429;
  constructor(status: HttpError['status'], message: string) {
    super(message);
    this.status = status;
  }
}
