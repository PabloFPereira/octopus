ALTER TABLE tb_app_sessao ADD COLUMN axon_automatico INTEGER NOT NULL DEFAULT 1 CHECK(axon_automatico IN (0,1));
CREATE TABLE tb_app_atividade (
  atividade_id TEXT NOT NULL,
  execucao_id TEXT NOT NULL REFERENCES tb_app_execucao(execucao_id),
  sessao_id TEXT NOT NULL REFERENCES tb_app_sessao(sessao_id),
  valor_json TEXT NOT NULL,
  inicio_timestamp TEXT NOT NULL,
  PRIMARY KEY(execucao_id, atividade_id)
) STRICT;
CREATE INDEX ix_atividade_sessao ON tb_app_atividade(sessao_id,inicio_timestamp);
