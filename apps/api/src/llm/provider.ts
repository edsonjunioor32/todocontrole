import {
  ExtractionSchema,
  parseMessage,
  type Extraction,
  type ParserContext,
} from '@todocontrole/core';
import { z } from 'zod';
import type { Logger } from '../lib/logger.ts';

export interface LLMProvider {
  extract<T>(input: { system: string; user: string; jsonSchema: object }): Promise<T>;
}

export interface OpenAICompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

const ChatResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

/** Cobre OpenAI, Hugging Face Inference Providers, NVIDIA NIM, Ollama, OpenRouter etc. */
export class OpenAICompatibleProvider implements LLMProvider {
  private readonly opts: Required<Omit<OpenAICompatibleOptions, 'apiKey'>> & { apiKey?: string };

  constructor(opts: OpenAICompatibleOptions) {
    this.opts = {
      timeoutMs: 3000,
      retries: 1,
      fetchImpl: fetch,
      ...opts,
      baseUrl: opts.baseUrl.replace(/\/+$/, ''),
    };
  }

  async extract<T>(input: { system: string; user: string; jsonSchema: object }): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.opts.retries; attempt++) {
      try {
        return await this.call<T>(input);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('falha no provedor de IA');
  }

  private async call<T>(input: { system: string; user: string; jsonSchema: object }): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const res = await this.opts.fetchImpl(`${this.opts.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(this.opts.timeoutMs),
      body: JSON.stringify({
        model: this.opts.model,
        temperature: 0,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'extraction', schema: input.jsonSchema, strict: false },
        },
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: input.user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`provedor de IA respondeu ${res.status}`);
    const body = ChatResponse.parse(await res.json());
    const content = body.choices[0]?.message.content ?? '';
    const json = content.replace(/^```(?:json)?\s*|\s*```$/g, '');
    return JSON.parse(json) as T;
  }
}

export const extractionJsonSchema = z.toJSONSchema(ExtractionSchema) as object;

export function buildSystemPrompt(today: string, ctx: ParserContext): string {
  return [
    'Você extrai dados de lançamentos financeiros em pt-BR. Responda só JSON no schema dado.',
    'Nunca calcule valores derivados (parcelas, splits, faturas). amount_cents é inteiro em centavos.',
    `Hoje é ${today} (America/Sao_Paulo).`,
    `Formas de pagamento conhecidas: ${(ctx.paymentAliases ?? []).map((p) => `${p.alias} (${p.kind})`).join(', ') || 'nenhuma'}.`,
    `Pessoas conhecidas: ${(ctx.personAliases ?? []).join(', ') || 'nenhuma'}.`,
  ].join('\n');
}

/** IA com validação Zod; em falha ou sem provedor, cai para o parser determinístico. */
export async function extractMessage(
  provider: LLMProvider | null,
  text: string,
  today: string,
  ctx: ParserContext,
  logger?: Logger,
): Promise<{ extraction: Extraction; via: 'llm' | 'parser' }> {
  if (provider) {
    try {
      const raw = await provider.extract<unknown>({
        system: buildSystemPrompt(today, ctx),
        user: text,
        jsonSchema: extractionJsonSchema,
      });
      const parsed = ExtractionSchema.safeParse(raw);
      if (parsed.success) return { extraction: parsed.data, via: 'llm' };
      logger?.warn('llm.invalid_output');
    } catch (err) {
      logger?.warn('llm.failed', { error: err instanceof Error ? err.name : 'unknown' });
    }
  }
  return { extraction: parseMessage(text, today, ctx), via: 'parser' };
}
