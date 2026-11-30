CREATE TABLE tb_app_workspace (
  workspace_id TEXT PRIMARY KEY, nome TEXT NOT NULL, criacao_timestamp TEXT NOT NULL
) STRICT;
CREATE TABLE tb_app_projeto (
  projeto_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES tb_app_workspace(workspace_id),
  nome TEXT NOT NULL, caminho_diretorio TEXT NOT NULL UNIQUE, arquivado INTEGER NOT NULL DEFAULT 0,
  criacao_timestamp TEXT NOT NULL
) STRICT;
CREATE TABLE tb_app_sessao (
  sessao_id TEXT PRIMARY KEY, projeto_id TEXT NOT NULL REFERENCES tb_app_projeto(projeto_id),
  agente_id TEXT NOT NULL CHECK (agente_id IN ('simulado','codex','claude')),
  nome TEXT NOT NULL, caminho_execucao TEXT NOT NULL, sessao_externa_id TEXT,
  estado TEXT NOT NULL CHECK (estado IN ('ociosa','executando','interrompida','falhou','encerrada')),
  criacao_timestamp TEXT NOT NULL, atualizacao_timestamp TEXT NOT NULL
) STRICT;
CREATE TABLE tb_app_execucao (
  execucao_id TEXT PRIMARY KEY, sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  estado TEXT NOT NULL, inicio_timestamp TEXT NOT NULL, fim_timestamp TEXT, codigo_saida INTEGER, erro TEXT
) STRICT;
CREATE TABLE tb_app_mensagem (
  mensagem_id TEXT PRIMARY KEY, sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  execucao_id TEXT NOT NULL REFERENCES tb_app_execucao(execucao_id), papel TEXT NOT NULL,
  conteudo TEXT NOT NULL, sequencia INTEGER NOT NULL, criacao_timestamp TEXT NOT NULL,
  UNIQUE(sessao_id, sequencia)
) STRICT;
CREATE TABLE tb_app_evento (
  evento_id TEXT PRIMARY KEY, sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  execucao_id TEXT NOT NULL REFERENCES tb_app_execucao(execucao_id), tipo TEXT NOT NULL,
  sequencia INTEGER NOT NULL, criacao_timestamp TEXT NOT NULL, UNIQUE(sessao_id, sequencia)
) STRICT;
CREATE TABLE tb_app_notificacao (
  notificacao_id TEXT PRIMARY KEY, sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  execucao_id TEXT NOT NULL REFERENCES tb_app_execucao(execucao_id), tipo TEXT NOT NULL,
  titulo TEXT NOT NULL, lida INTEGER NOT NULL DEFAULT 0, criacao_timestamp TEXT NOT NULL,
  UNIQUE(execucao_id, tipo)
) STRICT;
CREATE TABLE tb_app_preferencia (
  chave TEXT PRIMARY KEY, valor_json TEXT NOT NULL, atualizacao_timestamp TEXT NOT NULL
) STRICT;
CREATE INDEX ix_sessao_projeto_estado ON tb_app_sessao(projeto_id, estado);
CREATE INDEX ix_execucao_sessao_inicio ON tb_app_execucao(sessao_id, inicio_timestamp);
