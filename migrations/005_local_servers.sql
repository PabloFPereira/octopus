CREATE TABLE tb_app_servidor_local (
  servidor_id TEXT PRIMARY KEY,
  projeto_id TEXT NOT NULL REFERENCES tb_app_projeto(projeto_id),
  nome TEXT NOT NULL,
  caminho_execucao TEXT NOT NULL,
  comando TEXT NOT NULL,
  url TEXT NOT NULL,
  criacao_timestamp TEXT NOT NULL,
  atualizacao_timestamp TEXT NOT NULL
) STRICT;
CREATE INDEX ix_servidor_local_projeto ON tb_app_servidor_local(projeto_id);
