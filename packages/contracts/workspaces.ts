export interface SessionWorkspace {
  sessao_id: string; modo: 'isolado' | 'compartilhado'; caminho_projeto: string;
  caminho_worktree: string; subdiretorio: string; raiz_repositorio: string | null;
  git_comum: string | null; branch: string | null; branch_destino: string | null;
  commit_base: string | null; motivo: string | null; criado_em: string;
  retomar_historico?: boolean;
}
export type IntegrationState = 'aguardando' | 'preparando' | 'conflito' | 'validando' | 'revisao' | 'integrando' | 'integrada' | 'falhou' | 'cancelada' | 'interrompida';
export interface IntegrationJob {
  integracao_id: string; sessao_id: string; repo_chave: string; estado: IntegrationState;
  branch_origem: string; branch_destino: string; origem_sha: string; destino_sha: string | null;
  candidato_sha: string | null; caminho_candidato: string | null; tentativas: string[];
  comandos: string[]; arquivos: string[]; conflitos: string[]; diff: string; logs: string;
  erro: string | null; criado_em: string; atualizado_em: string;
}
export interface WorkspaceReport {
  ambiente: SessionWorkspace | null; integracoes: IntegrationJob[]; comandos: string[];
}
export interface ConflictFile {
  caminho: string; conteudo: string | null; binario: boolean;
}
export interface WorkspaceCoordinator {
  acquire(session: import('./index').Session): Promise<{ session: import('./index').Session; release: () => void }>;
}
