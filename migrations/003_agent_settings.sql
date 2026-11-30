-- The original session CHECK did not include approval. Preserve its states and
-- persist the live approval state through pending approvals instead of rewriting history.
ALTER TABLE tb_app_sessao ADD COLUMN modelo TEXT NOT NULL DEFAULT '';
ALTER TABLE tb_app_sessao ADD COLUMN esforco TEXT NOT NULL DEFAULT 'padrao';
ALTER TABLE tb_app_sessao ADD COLUMN modo_acesso TEXT NOT NULL DEFAULT 'leitura';
ALTER TABLE tb_app_sessao ADD COLUMN modelo_efetivo TEXT;
ALTER TABLE tb_app_execucao ADD COLUMN modelo TEXT;
ALTER TABLE tb_app_execucao ADD COLUMN configuracao_json TEXT;
CREATE TABLE tb_app_aprovacao (
  aprovacao_id TEXT PRIMARY KEY,
  sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  execucao_id TEXT NOT NULL REFERENCES tb_app_execucao(execucao_id),
  ferramenta TEXT NOT NULL, entrada TEXT NOT NULL,
  estado TEXT NOT NULL CHECK(estado IN ('pendente','aprovada','recusada','cancelada')),
  criacao_timestamp TEXT NOT NULL, decisao_timestamp TEXT
) STRICT;
CREATE INDEX ix_aprovacao_sessao_estado ON tb_app_aprovacao(sessao_id,estado);
