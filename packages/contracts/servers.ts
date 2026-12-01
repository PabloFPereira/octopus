import { z } from 'zod';

export function isLocalHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
      (url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(url.hostname));
  } catch { return false; }
}
export const localServerInput = z.object({
  nome: z.string().trim().min(1, 'Informe um nome.').max(100), projeto_id: z.string().uuid(),
  caminho_execucao: z.string().trim().min(1).max(4096), comando: z.string().trim().min(1, 'Informe o comando de início.').max(4096),
  url: z.string().trim().max(2048).refine(isLocalHttpUrl, 'Use uma URL HTTP/HTTPS de localhost, 127.0.0.1 ou [::1], sem credenciais.'),
}).strict();
export const serverSchemas = {
  salvar: localServerInput.extend({ servidor_id: z.string().uuid().optional() }).strict(),
  id: z.object({ servidor_id: z.string().uuid() }).strict(),
  pasta: z.object({ projeto_id: z.string().uuid(), caminho_execucao: z.string().trim().min(1).max(4096) }).strict(),
  abrir: z.object({ url: localServerInput.shape.url }).strict(),
  agente: z.object({ name: localServerInput.shape.nome, command: localServerInput.shape.comando, url: localServerInput.shape.url, directory: localServerInput.shape.caminho_execucao.optional(), restart: z.boolean().optional() }).strict(),
  encerrar: z.object({ pid: z.number().int().min(5).max(4294967295), porta: z.number().int().min(1).max(65535), processo: z.string().min(1).max(200), inicio_timestamp: z.string().datetime({ offset: true }) }).strict(),
};
export type ListenerTarget = z.infer<typeof serverSchemas.encerrar>;
export type LocalServerInput = z.infer<typeof localServerInput>;
export interface LocalServer extends LocalServerInput { servidor_id: string; projeto: string; criacao_timestamp: string; atualizacao_timestamp: string }
export interface LocalListener { porta: number; pid: number; processo: string; enderecos: string[]; memoria_bytes: number | null; inicio_timestamp: string | null; servidor_id: string | null; url: string | null; bloqueio_encerramento?: string | null }
export interface LocalServerView extends LocalServer {
  estado: 'parado' | 'iniciando' | 'online' | 'sem_porta' | 'falhou' | 'parando' | 'externo';
  pid: number | null; pid_porta: number | null; gerenciado: boolean; porta: number; inicio_timestamp: string | null; codigo_saida: number | null; erro: string | null;
  http: { codigo: number | null; tempo_ms: number | null; erro: string | null } | null;
  memoria_bytes: number | null;
}
export interface LocalServersReport { servidores: LocalServerView[]; portas: LocalListener[]; atualizado_em: string; aviso: string | null }
export interface ServerCommandSuggestion { nome: string; comando: string }
export interface LocalServerLogs { texto: string; ativo: boolean }
