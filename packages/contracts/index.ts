import { z } from 'zod';
import type { LocalServer, LocalServerInput, LocalServerLogs, LocalServersReport, ServerCommandSuggestion, ListenerTarget } from './servers';
import type { SessionWorkspace, WorkspaceReport, IntegrationJob, ConflictFile } from './workspaces';
export type { SessionWorkspace, WorkspaceReport, IntegrationJob, ConflictFile } from './workspaces';
export type { LocalServer, LocalServerInput, LocalServerLogs, LocalServersReport, LocalServerView, LocalListener, ServerCommandSuggestion, ListenerTarget } from './servers';

export const agentSchema = z.enum(['simulado', 'codex', 'claude']);
export type AgentId = z.infer<typeof agentSchema>;
export type SessionState = 'ociosa' | 'executando' | 'aguardando_aprovacao' | 'interrompida' | 'falhou' | 'encerrada';
export type ExecutionState = 'executando' | 'concluida' | 'cancelada' | 'falhou' | 'interrompida';
export type NoticeType = 'concluida' | 'falhou' | 'cancelada' | 'interrompida' | 'aprovacao';
export const effortSchema = z.enum(['padrao', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
export const accessSchema = z.enum(['leitura', 'aprovacao', 'direto']);
export const modelSchema = z.string().trim().max(150).regex(/^(?:[a-zA-Z0-9_][a-zA-Z0-9._:/\[\]-]*)?$/, 'Identificador de modelo inválido.');
export interface AgentSettings { modelo: string; esforco: z.infer<typeof effortSchema>; modo_acesso: z.infer<typeof accessSchema> }
export interface ModelOption { id: string; nome: string; descricao: string; esforcos: string[]; padrao?: boolean }
export interface ModelCatalog { modelos: ModelOption[]; aviso: string | null }
export interface Approval { aprovacao_id: string; sessao_id: string; execucao_id: string; ferramenta: string; entrada: string; estado: 'pendente' | 'aprovada' | 'recusada' | 'cancelada'; criacao_timestamp: string }
export interface TokenUsage { entrada: number; saida: number; cache_leitura: number; cache_escrita: number; raciocinio: number; total: number; custo_usd: number | null }
export interface UsageSignal { acumulado: TokenUsage; turno?: TokenUsage; parcial?: boolean }
export interface RecordedUsage extends TokenUsage { parcial: boolean }
export interface UsageBudget { limite_mensal: number | null; bloquear: boolean }
export interface UsageFilter { inicio?: string; fim?: string; projeto_id?: string; sessao_id?: string; agente_id?: AgentId }
export interface UsageRecord { execucao_id: string; sessao_id: string; projeto_id: string; projeto: string; sessao: string; agente_id: AgentId; modelo: string | null; inicio_timestamp: string; estado: ExecutionState; uso: RecordedUsage | null }
export interface UsageReport { registros: UsageRecord[]; projetos: Pick<Project, 'projeto_id' | 'nome'>[]; totais: TokenUsage; medidas: number; sem_medicao: number; parciais: number; custos_informados: number; orcamento: UsageBudget; tokens_mes: number }
export { isSessionBusy } from './state';
export interface Project { projeto_id: string; nome: string; caminho_diretorio: string; arquivado: boolean }
export interface Session extends AgentSettings {
  sessao_id: string; projeto_id: string; agente_id: AgentId; nome: string;
  caminho_execucao: string; estado: SessionState; sessao_externa_id: string | null;
  criacao_timestamp: string; atualizacao_timestamp: string;
  axon_ativo: number; axon_decisoes: number;
  axon_automatico?: number;
  modelo_efetivo: string | null;
  ambiente?: SessionWorkspace;
}
export interface AgentActivity {
  id: string; tipo: 'comando' | 'arquivo' | 'leitura' | 'busca' | 'axon' | 'agente';
  titulo: string; estado: 'executando' | 'concluida' | 'falhou' | 'interrompida';
  detalhe?: string; saida?: string; codigo_saida?: number | null;
}
export interface ExecutionActivity extends AgentActivity {
  sessao_id: string; execucao_id: string; inicio_timestamp: string; fim_timestamp: string | null;
}
export interface Message {
  mensagem_id: string; sessao_id: string; execucao_id: string; papel: 'usuario' | 'assistente' | 'sistema' | 'contexto';
  conteudo: string; sequencia: number; criacao_timestamp: string;
  modelo?: string | null;
}
export interface Notice {
  notificacao_id: string; sessao_id: string; execucao_id: string; tipo: NoticeType;
  titulo: string; lida: boolean; criacao_timestamp: string;
}
export interface AgentAvailability {
  agente_id: AgentId; nome: string; disponivel: boolean; versao: string | null;
  executavel: string | null; motivo: string | null;
  capacidades: { streaming: boolean; retomada: boolean; aprovacao: boolean; politica: string };
}
export interface Layout { abertas: string[]; ativa: string | null; dividido: boolean; tema: 'escuro' | 'claro'; som: boolean; silenciadas: string[]; projetos_recolhidos?: string[]; largura_sidebar?: number; sidebar_oculta?: boolean }
export interface Snapshot { projetos: Project[]; sessoes: Session[]; notificacoes: Notice[]; agentes: AgentAvailability[]; layout: Layout; aprovacoes: Approval[]; foco_pendente?: { sessao_id: string; notificacao_id?: string } | null }
export interface GitStatus { disponivel: boolean; branch: string | null; arquivos: string[]; diff: string; erro: string | null }
export interface AxonStatus {
  instalado: boolean; versao: string | null; indexado: boolean; arquivos: number; simbolos: number;
  decisoes: number; ultima_indexacao: string | null; aviso: string | null;
}
export interface AxonSource {
  caminho: string; nome: string; linha: number; assinatura: string; codigo: string;
  chamadores: string[]; dependencias: string[];
}
export interface AxonDecision { id: number; titulo: string; decisao: string; motivo: string }
export interface AxonPreview {
  contexto_id: string; fontes: AxonSource[]; decisoes: AxonDecision[]; avisos: string[];
  texto: string; caracteres: number; expira_timestamp: string;
}
export interface AxonContextProvider { consume(session: Session, prompt: string, id?: string): string | null; prepare?(session: Session, prompt: string): Promise<AxonPreview> }
export type AppEvent =
  | { tipo: 'estado'; sessao: Session }
  | { tipo: 'mensagem'; mensagem: Message }
  | { tipo: 'atividade'; atividade: ExecutionActivity }
  | { tipo: 'delta'; sessao_id: string; execucao_id: string; conteudo: string }
  | { tipo: 'notificacao'; notificacao: Notice }
  | { tipo: 'aprovacao'; aprovacao: Approval }
  | { tipo: 'consumo'; sessao_id: string; execucao_id: string }
  | { tipo: 'servidores'; servidor_id: string }
  | { tipo: 'integracao'; sessao_id: string }
  | { tipo: 'foco'; sessao_id: string; notificacao_id?: string };
export type ApprovalEvent = { tipo: 'aprovacao'; aprovacao: Approval };

const id = z.string().uuid();
const name = z.string().trim().min(1, 'Informe um nome.').max(100);
export const schemas = {
  projetoCriar: z.object({ nome: name, caminho_diretorio: z.string().trim().min(1).max(4096) }).strict(),
  projetoArquivar: z.object({ projeto_id: id }).strict(),
  sessaoCriar: z.object({ projeto_id: id, agente_id: agentSchema, nome: name, modelo: modelSchema.optional(), esforco: effortSchema.optional(), modo_acesso: accessSchema.optional() }).strict(),
  agenteConfigurar: z.object({ sessao_id: id, modelo: modelSchema, esforco: effortSchema, modo_acesso: accessSchema }).strict(),
  agenteId: z.object({ agente_id: agentSchema }).strict(),
  aprovar: z.object({ sessao_id: id, aprovacao_id: id, aprovar: z.boolean() }).strict(),
  sessaoId: z.object({ sessao_id: id }).strict(),
  integracaoId: z.object({ integracao_id: id }).strict(),
  integracaoConfigurar: z.object({ sessao_id: id, comandos: z.array(z.string().trim().min(1).max(2000)).max(8) }).strict(),
  integracaoConflito: z.object({ integracao_id: id, caminho: z.string().min(1).max(4096) }).strict(),
  integracaoResolver: z.object({ integracao_id: id, caminho: z.string().min(1).max(4096), escolha: z.enum(['destino','sessao','manual']), conteudo: z.string().max(512000).optional() }).strict(),
  sessaoRenomear: z.object({ sessao_id: id, nome: name }).strict(),
  enviar: z.object({ sessao_id: id, mensagem: z.string().trim().min(1).max(32000), contexto_id: id.optional() }).strict(),
  axonConfigurar: z.object({ sessao_id: id, ativo: z.boolean(), incluir_decisoes: z.boolean(), automatico: z.boolean().optional() }).strict(),
  axonPreparar: z.object({ sessao_id: id, mensagem: z.string().trim().min(1).max(32000) }).strict(),
  notificacaoLer: z.object({ notificacao_id: id.nullable() }).strict(),
  notificacaoAbrir: z.object({ sessao_id: id, notificacao_id: id.optional() }).strict(),
  usoConsultar: z.object({ inicio: z.iso.datetime().optional(), fim: z.iso.datetime().optional(), projeto_id: id.optional(), sessao_id: id.optional(), agente_id: agentSchema.optional() }).strict(),
  usoOrcamento: z.object({ limite_mensal: z.number().int().positive().max(1_000_000_000_000).nullable(), bloquear: z.boolean() }).strict(),
  layout: z.object({ abertas: z.array(id).max(100), ativa: id.nullable(), dividido: z.boolean(),
    tema: z.enum(['escuro', 'claro']), som: z.boolean(), silenciadas: z.array(id).max(1000), projetos_recolhidos: z.array(id).max(1000).optional(), largura_sidebar: z.number().int().min(220).max(400).optional(), sidebar_oculta: z.boolean().optional() }).strict(),
};
export interface OctopusApi {
  carregar(): Promise<Snapshot>;
  selecionarDiretorio(): Promise<string | null>;
  criarProjeto(input: z.infer<typeof schemas.projetoCriar>): Promise<Project>;
  arquivarProjeto(projeto_id: string): Promise<void>;
  criarSessao(input: z.infer<typeof schemas.sessaoCriar>): Promise<Session>;
  renomearSessao(sessao_id: string, nome: string): Promise<Session>;
  configurarAgente(sessao_id: string, configuracao: AgentSettings): Promise<Session>;
  modelos(agente_id: AgentId): Promise<ModelCatalog>;
  abrirLink(url: string): Promise<void>;
  aprovar(sessao_id: string, aprovacao_id: string, aprovar: boolean): Promise<void>;
  mensagens(sessao_id: string): Promise<Message[]>;
  atividades(sessao_id: string): Promise<ExecutionActivity[]>;
  enviar(sessao_id: string, mensagem: string, contexto_id?: string): Promise<void>;
  axonStatus(sessao_id: string): Promise<AxonStatus>;
  axonConfigurar(sessao_id: string, ativo: boolean, incluir_decisoes: boolean, automatico?: boolean): Promise<Session>;
  axonPreparar(sessao_id: string, mensagem: string): Promise<AxonPreview>;
  axonIndexar(sessao_id: string): Promise<AxonStatus>;
  cancelar(sessao_id: string): Promise<void>;
  encerrar(sessao_id: string): Promise<void>;
  git(sessao_id: string): Promise<GitStatus>;
  ambiente(sessao_id: string): Promise<WorkspaceReport>;
  prepararAmbiente(sessao_id: string): Promise<Session>;
  configurarIntegracao(sessao_id: string, comandos: string[]): Promise<void>;
  enfileirarIntegracao(sessao_id: string): Promise<IntegrationJob>;
  aprovarIntegracao(integracao_id: string): Promise<void>;
  repetirIntegracao(integracao_id: string): Promise<void>;
  cancelarIntegracao(integracao_id: string): Promise<void>;
  conflitoIntegracao(integracao_id: string, caminho: string): Promise<ConflictFile>;
  resolverIntegracao(integracao_id: string, caminho: string, escolha: 'destino' | 'sessao' | 'manual', conteudo?: string): Promise<void>;
  validarResolucao(integracao_id: string): Promise<void>;
  lerNotificacao(notificacao_id: string | null): Promise<void>;
  abrirSessaoNotificada(sessao_id: string, notificacao_id?: string): Promise<{ sessao: Session; projeto: Project }>;
  consultarUso(filtro: UsageFilter): Promise<UsageReport>;
  salvarOrcamento(orcamento: UsageBudget): Promise<UsageBudget>;
  salvarLayout(layout: Layout): Promise<void>;
  servidoresLocais(): Promise<LocalServersReport>;
  salvarServidor(input: LocalServerInput & { servidor_id?: string }): Promise<LocalServer>;
  iniciarServidor(servidor_id: string): Promise<void>;
  pararServidor(servidor_id: string): Promise<void>;
  encerrarProcessoServidor(alvo: ListenerTarget): Promise<void>;
  reiniciarServidor(servidor_id: string): Promise<void>;
  removerServidor(servidor_id: string): Promise<void>;
  logsServidor(servidor_id: string): Promise<LocalServerLogs>;
  comandosServidor(projeto_id: string, caminho_execucao: string): Promise<ServerCommandSuggestion[]>;
  abrirServidor(url: string): Promise<void>;
  escutar(listener: (evento: AppEvent | ApprovalEvent) => void): () => void;
}
