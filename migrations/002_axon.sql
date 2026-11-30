ALTER TABLE tb_app_sessao ADD COLUMN axon_ativo INTEGER NOT NULL DEFAULT 0 CHECK (axon_ativo IN (0,1));
ALTER TABLE tb_app_sessao ADD COLUMN axon_decisoes INTEGER NOT NULL DEFAULT 0 CHECK (axon_decisoes IN (0,1));
