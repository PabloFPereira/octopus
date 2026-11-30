ALTER TABLE tb_app_execucao ADD COLUMN uso_json TEXT;
ALTER TABLE tb_app_execucao ADD COLUMN uso_base_json TEXT;
CREATE TABLE tb_app_consumo_base (
  agente_id TEXT NOT NULL,
  sessao_externa_id TEXT NOT NULL,
  uso_json TEXT NOT NULL,
  PRIMARY KEY (agente_id, sessao_externa_id)
);
CREATE INDEX idx_execucao_inicio ON tb_app_execucao(inicio_timestamp);
