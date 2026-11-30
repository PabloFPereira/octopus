import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent, Layout, OctopusApi } from '../../../packages/contracts';

const api: OctopusApi = {
  carregar: () => ipcRenderer.invoke('app:carregar'),
  selecionarDiretorio: () => ipcRenderer.invoke('projeto:selecionar'),
  criarProjeto: input => ipcRenderer.invoke('projeto:criar', input),
  arquivarProjeto: projeto_id => ipcRenderer.invoke('projeto:arquivar', { projeto_id }),
  criarSessao: input => ipcRenderer.invoke('sessao:criar', input),
  renomearSessao: (sessao_id, nome) => ipcRenderer.invoke('sessao:renomear', { sessao_id, nome }),
  configurarAgente: (sessao_id, configuracao) => ipcRenderer.invoke('agente:configurar', { sessao_id, ...configuracao }),
  modelos: agente_id => ipcRenderer.invoke('agente:modelos', { agente_id }),
  aprovar: (sessao_id, aprovacao_id, aprovar) => ipcRenderer.invoke('agente:aprovar', { sessao_id, aprovacao_id, aprovar }),
  abrirLink: url => ipcRenderer.invoke('app:abrir-link', url),
  mensagens: sessao_id => ipcRenderer.invoke('sessao:mensagens', { sessao_id }),
  enviar: (sessao_id, mensagem, contexto_id) => ipcRenderer.invoke('sessao:enviar', { sessao_id, mensagem, contexto_id }),
  axonStatus: sessao_id => ipcRenderer.invoke('axon:status', { sessao_id }),
  axonConfigurar: (sessao_id, ativo, incluir_decisoes) => ipcRenderer.invoke('axon:configurar', { sessao_id, ativo, incluir_decisoes }),
  axonPreparar: (sessao_id, mensagem) => ipcRenderer.invoke('axon:preparar', { sessao_id, mensagem }),
  axonIndexar: sessao_id => ipcRenderer.invoke('axon:indexar', { sessao_id }),
  cancelar: sessao_id => ipcRenderer.invoke('sessao:cancelar', { sessao_id }),
  encerrar: sessao_id => ipcRenderer.invoke('sessao:encerrar', { sessao_id }),
  git: sessao_id => ipcRenderer.invoke('sessao:git', { sessao_id }),
  lerNotificacao: notificacao_id => ipcRenderer.invoke('notificacao:ler', { notificacao_id }),
  abrirSessaoNotificada: (sessao_id, notificacao_id) => ipcRenderer.invoke('notificacao:abrir', { sessao_id, notificacao_id }),
  consultarUso: filtro => ipcRenderer.invoke('uso:consultar', filtro),
  salvarOrcamento: orcamento => ipcRenderer.invoke('uso:orcamento', orcamento),
  salvarLayout: (layout: Layout) => ipcRenderer.invoke('layout:salvar', layout),
  servidoresLocais: () => ipcRenderer.invoke('servidor:listar'),
  salvarServidor: input => ipcRenderer.invoke('servidor:salvar', input),
  iniciarServidor: servidor_id => ipcRenderer.invoke('servidor:iniciar', { servidor_id }),
  pararServidor: servidor_id => ipcRenderer.invoke('servidor:parar', { servidor_id }),
  encerrarProcessoServidor: alvo => ipcRenderer.invoke('servidor:encerrar-processo', alvo),
  reiniciarServidor: servidor_id => ipcRenderer.invoke('servidor:reiniciar', { servidor_id }),
  removerServidor: servidor_id => ipcRenderer.invoke('servidor:remover', { servidor_id }),
  logsServidor: servidor_id => ipcRenderer.invoke('servidor:logs', { servidor_id }),
  comandosServidor: (projeto_id, caminho_execucao) => ipcRenderer.invoke('servidor:comandos', { projeto_id, caminho_execucao }),
  abrirServidor: url => ipcRenderer.invoke('servidor:abrir', { url }),
  escutar: listener => {
    const receive = (_: Electron.IpcRendererEvent, value: AppEvent) => listener(value);
    ipcRenderer.on('app:evento', receive);
    return () => { ipcRenderer.removeListener('app:evento', receive); };
  },
};
contextBridge.exposeInMainWorld('octopus', api);
