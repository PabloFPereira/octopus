CREATE TABLE tb_app_ambiente (
  sessao_id TEXT PRIMARY KEY REFERENCES tb_app_sessao(sessao_id), valor_json TEXT NOT NULL
) STRICT;
CREATE TABLE tb_app_integracao (
  integracao_id TEXT PRIMARY KEY, sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  repo_chave TEXT NOT NULL, estado TEXT NOT NULL, valor_json TEXT NOT NULL, criado_em TEXT NOT NULL
) STRICT;
CREATE INDEX ix_integracao_fila ON tb_app_integracao(repo_chave, criado_em);
CREATE TABLE tb_app_integracao_config (
  projeto_id TEXT PRIMARY KEY REFERENCES tb_app_projeto(projeto_id), comandos_json TEXT NOT NULL
) STRICT;
