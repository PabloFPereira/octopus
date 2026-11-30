import type { TokenUsage, UsageSignal } from '../contracts';
import { cleanUsage } from '../core/usage';

export function claudeUsage(event: Record<string, any>): UsageSignal | null {
  const models = Object.values(event.modelUsage ?? {}) as Record<string, any>[];
  const main = event.usage;
  const fromMain = main && typeof main.input_tokens === 'number' ? cleanUsage({
    entrada: main.input_tokens + (main.cache_read_input_tokens ?? 0) + (main.cache_creation_input_tokens ?? 0), saida: main.output_tokens,
    cache_leitura: main.cache_read_input_tokens, cache_escrita: main.cache_creation_input_tokens,
    total: main.input_tokens + (main.cache_read_input_tokens ?? 0) + (main.cache_creation_input_tokens ?? 0) + (main.output_tokens ?? 0),
  }) : undefined;
  if (!models.length) return fromMain ? { acumulado: fromMain, turno: fromMain, parcial: true } : null;
  const sum = (key: string) => models.reduce((total, row) => total + (typeof row[key] === 'number' ? row[key] : 0), 0);
  const input = sum('inputTokens') + sum('cacheReadInputTokens') + sum('cacheCreationInputTokens');
  return { acumulado: cleanUsage({ entrada: input, saida: sum('outputTokens'), cache_leitura: sum('cacheReadInputTokens'), cache_escrita: sum('cacheCreationInputTokens'), total: input + sum('outputTokens'), custo_usd: event.total_cost_usd }), turno: fromMain };
}
export function codexUsage(value: Record<string, any>): UsageSignal | null {
  const convert = (row: any): TokenUsage | undefined => row && typeof row.totalTokens === 'number' ? cleanUsage({ entrada: row.inputTokens, saida: row.outputTokens, cache_leitura: row.cachedInputTokens, cache_escrita: row.cacheWriteInputTokens, raciocinio: row.reasoningOutputTokens, total: row.totalTokens }) : undefined;
  const accumulated = convert(value.total);
  return accumulated ? { acumulado: accumulated, turno: convert(value.last) } : null;
}
