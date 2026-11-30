import type { TokenUsage } from '../contracts';

export const emptyUsage = (): TokenUsage => ({ entrada: 0, saida: 0, cache_leitura: 0, cache_escrita: 0, raciocinio: 0, total: 0, custo_usd: null });
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const cost = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export function cleanUsage(value: Partial<TokenUsage>): TokenUsage {
  return { entrada: count(value.entrada), saida: count(value.saida), cache_leitura: count(value.cache_leitura), cache_escrita: count(value.cache_escrita), raciocinio: count(value.raciocinio), total: count(value.total), custo_usd: cost(value.custo_usd) };
}
export function subtractUsage(current: TokenUsage, baseline: TokenUsage): TokenUsage {
  const value = emptyUsage();
  for (const key of ['entrada', 'saida', 'cache_leitura', 'cache_escrita', 'raciocinio', 'total'] as const) value[key] = Math.max(0, current[key] - baseline[key]);
  value.custo_usd = current.custo_usd !== null && baseline.custo_usd !== null ? Math.max(0, current.custo_usd - baseline.custo_usd) : null;
  return value;
}
// Budget boundaries follow the user's workspace time zone, independently of the host clock's zone.
export function budgetMonthStart(date = new Date()): string {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: 'numeric' });
  const parts = format.formatToParts(date);
  const year = Number(parts.find(p => p.type === 'year')!.value); const month = Number(parts.find(p => p.type === 'month')!.value);
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', timeZoneName: 'shortOffset' }).formatToParts(new Date(Date.UTC(year, month - 1, 1, 12))).find(p => p.type === 'timeZoneName')!.value;
  const match = offset.match(/GMT([+-])(\d+)(?::(\d+))?/);
  const minutes = match ? (Number(match[2]) * 60 + Number(match[3] ?? 0)) * (match[1] === '-' ? -1 : 1) : 0;
  return new Date(Date.UTC(year, month - 1, 1) - minutes * 60_000).toISOString();
}
