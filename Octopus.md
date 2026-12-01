# Octopus

> Uma central de comando para múltiplos agentes de IA trabalhando em paralelo.

**Tipo:** aplicação desktop de produtividade e desenvolvimento assistido por IA  
**Status:** código-fonte 1.2.0, com worktrees por sessão, fila de integração revisada, execução CLI, atividade separada da resposta final, Axon automático e servidores persistentes. Os instaladores públicos existentes são da versão 1.0.0; consulte o README e `docs/isolamento-e-integracao.md`. O documento também mantém o planejamento original de evolução.
**Versão:** 1.0  
**Idioma inicial:** português (Brasil)

**Implementação em 30/11/2026:** fundação Electron/React/TypeScript/SQLite, projetos, processos independentes, streaming, cancelamento, abas, dois painéis, notificações e histórico. Adaptadores Claude/Codex com modelo, esforço, leitura/escrita e aprovações configuráveis; provas autenticadas básicas concluídas. PTY, worktrees e validação ampliada de segurança/retomada continuam pendentes. Consulte [README.md](README.md) e [docs/desenvolvimento.md](docs/desenvolvimento.md) para o escopo executável.

**Integração Axon:** implementada a consulta local por projeto, com índice explícito, prévia de contexto, decisões opcionais e envio do pacote aprovado aos adaptadores. A busca e a interface foram validadas com o Axon real e processos simulados; economia de tokens ainda não medida. Veja [docs/axon-integracao.md](docs/axon-integracao.md).

**Configuração e conversa:** adicionados modelo, esforço e política de aprovação por sessão, identificação do modelo efetivo, edição por Claude/Codex através dos protocolos oficiais e renderização Markdown. Provas reais de escrita após aprovação passaram em diretórios temporários do Windows; a validação ampla de segurança e retomada continua em andamento.

**Interface e consumo:** controles de modelo e Axon integrados à caixa de mensagem; projetos recolhíveis, lista redimensionável e preferências persistentes; rascunhos mantidos ao trocar abas; ícone Octopus e remoção da flag de preview. Notificações abrem a conversa correspondente. Medições de tokens dos protocolos são registradas em novas execuções, com filtros e limite mensal opcional para novos envios. Históricos sem medição e bases parciais são identificados explicitamente; não há sincronização da cota das assinaturas nem cálculo de economia do Axon.

**Localhost:** adicionado painel no topo para portas TCP/processos do Windows e servidores cadastrados por projeto. Inclui comandos sugeridos do package.json, início/parada/reinício de processos próprios, logs limitados e verificação HTTP local. Não inicia cadastros automaticamente. Na lista de portas, processos externos podem ser encerrados após confirmação, com validação de identidade e proteção de serviços do Windows e do próprio Octopus. Consulte o README para escopo e limites.

## 1. Visão do produto

O Octopus é uma plataforma centralizada para administrar múltiplas sessões de inteligência artificial de maneira simultânea e independente. A proposta é permitir que um desenvolvedor trabalhe em cinco, seis ou mais projetos sem precisar abrir diversas instâncias do VS Code, alternar entre terminais ou administrar manualmente diferentes ferramentas de IA.

Cada sessão possui seu próprio diretório de trabalho, agente, histórico, configuração, processo de execução e contexto. Em uma mesma janela, o usuário pode acompanhar o Claude Code desenvolvendo uma API, o Codex corrigindo um erro em outro repositório e outros agentes trabalhando em tarefas independentes.

O Octopus não pretende substituir os modelos de IA ou criar um novo modelo de linguagem. Seu papel é fornecer uma camada de gerenciamento, execução, acompanhamento e organização das ferramentas existentes.

## 2. Problema e objetivos

Atualmente, trabalhar com vários agentes exige alternar entre janelas, terminais e repositórios. Isso dificulta acompanhar atividades, identificar agentes que aguardam autorização, recuperar sessões e controlar alterações concorrentes.

O Octopus deve:

- Centralizar sessões de IA em uma única aplicação.
- Permitir a execução paralela de agentes em projetos distintos.
- Suportar diferentes ferramentas de IA por meio de adaptadores.
- Preservar histórico e contexto de cada sessão sem misturá-los.
- Exibir o estado de execução, solicitações de autorização e alterações em arquivos.
- Permitir retomar sessões quando a ferramenta de origem oferecer suporte.
- Reduzir a necessidade de alternar entre aplicativos.
- Garantir controle explícito do usuário sobre operações de risco.

Não fazem parte do MVP: treinamento de modelos, colaboração multiusuário, execução distribuída em nuvem, substituição completa de um IDE ou agentes autônomos que delegam tarefas entre si.

## 3. Conceitos fundamentais

| Conceito | Definição |
|---|---|
| Workspace | Agrupamento lógico de projetos e sessões. |
| Projeto | Diretório local ou repositório Git cadastrado. |
| Agente | Ferramenta de IA instalada, como Claude Code ou Codex CLI. |
| Sessão | Conversa independente associada a um projeto, agente e diretório de execução. |
| Execução | Processo ou turno de trabalho de um agente dentro de uma sessão. |
| Evento | Mensagem, saída de terminal, alteração, erro ou solicitação de aprovação. |
| Worktree | Diretório Git separado para permitir alterações paralelas em branches diferentes. |

Um projeto pode possuir várias sessões. Cada sessão pertence a exatamente um projeto e utiliza um agente por vez. A troca de provedor cria uma nova sessão, podendo importar um resumo explicitamente autorizado pelo usuário.

## 4. Cenário de utilização

| Sessão | Projeto | Agente | Atividade | Estado ilustrativo |
|---|---|---|---|---|
| 01 | Axon | Claude Code | Implementar busca semântica | Executando |
| 02 | API de vendas | Codex | Corrigir testes | Aguardando aprovação |
| 03 | Dashboard | Claude Code | Refatorar componentes | Executando |
| 04 | Pipeline de dados | Codex | Validar esquema | Concluída |
| 05 | Aplicação pessoal | Claude Code | Criar documentação | Ociosa |
| 06 | Infraestrutura | Codex | Revisar configuração | Executando |

O usuário pode alternar entre as sessões sem interromper as execuções, abrir duas ou mais lado a lado e receber alertas quando alguma exigir intervenção. Os estados acima são exemplos, não resultados de uma implementação existente.

## 5. Experiência e interface

A interface deve ser minimalista, responsiva dentro da janela desktop, com modo escuro e claro, atalhos de teclado e densidade de informação adequada a monitores grandes.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ OCTOPUS       Workspace pessoal       3 executando   1 aprovação   + │
├───────────────────┬──────────────────────────────────────────────────┤
│ PROJETOS          │ Axon × | API × | Dashboard × | Pipeline × | +    │
│ ▾ Axon            ├────────────────────────┬─────────────────────────┤
│   ● Claude Code   │ SESSÃO 01 · Claude     │ SESSÃO 02 · Codex       │
│ ▾ API de vendas   │ Projeto: Axon          │ Projeto: API            │
│   ! Codex         │ Conversa e ferramentas │ Conversa e ferramentas  │
│ ▾ Dashboard       │ ...                    │ Aprovar operação?       │
│   ● Claude Code   │ [Mensagem...]          │ [Aprovar] [Recusar]     │
│ ▾ Pipeline        ├────────────────────────┴─────────────────────────┤
│   ✓ Codex         │ Arquivos alterados | Git diff | Terminal | Logs  │
│ Configurações     │ CPU / RAM local · Estado das sessões             │
└───────────────────┴──────────────────────────────────────────────────┘
```

### 5.1 Painel principal

- Barra lateral com projetos, sessões, busca, filtros e indicadores de estado.
- Abas persistentes com opção de fixar, reordenar, fechar e reabrir sessões.
- Visualização individual, dividida em dois painéis ou grade de quatro/seis sessões.
- Contadores de execução, falhas e aprovações pendentes.
- Indicador de mensagens não lidas e última atividade.
- Foco rápido por atalho; navegação completa por teclado.

### 5.2 Tela de conversa

Deve exibir nome do agente, modelo quando informado pela ferramenta, diretório, branch, mensagens, blocos de código, resultados de ferramentas, erros, ações pendentes e histórico. A entrada deve permitir texto multilinha e referências a arquivos locais quando suportadas. Deve existir opção de copiar mensagens e exportar histórico em Markdown ou JSON, com aviso sobre possíveis informações sensíveis.

### 5.3 Painel técnico

Terminal integrado, explorador de arquivos, alterações Git, logs e consumo local de recursos. Um editor leve para visualizar e revisar arquivos é evolução desejável; não é obrigatório construir um IDE completo. Métricas de tokens e custos devem aparecer somente quando disponibilizadas por fontes confiáveis, distinguindo estimativa de valor real.

### 5.4 Criação de sessão

1. Selecionar ou cadastrar projeto e diretório.
2. Selecionar agente instalado e, se suportado, modelo.
3. Definir nome, modo de acesso e política de aprovação.
4. Escolher diretório original ou worktree dedicada, quando aplicável.
5. Validar disponibilidade da ferramenta e permissões.
6. Iniciar sessão e enviar primeira mensagem.

### 5.5 Notificações

Notificações locais para conclusão de execução, falha, solicitação de aprovação e perda de conexão/processo. Agrupar eventos repetidos, permitir silenciar sessões e nunca interpretar silêncio como aprovação.

#### 5.5.1 Central de notificações por área de trabalho (MVP)

Cada área de trabalho deve notificar o usuário automaticamente quando o agente finalizar a tarefa atual, mesmo que outra aba esteja selecionada ou que o Octopus esteja minimizado. A sessão permanece aberta e disponível para novos comandos; finalizar uma tarefa não significa encerrar a sessão ou concluir todo o projeto.

- Notificação nativa do sistema operacional, com nome do projeto, área de trabalho, agente, resultado e horário.
- Notificação interna com contador de eventos não lidos na aba e central de notificações com histórico persistente.
- Ao clicar na notificação, restaurar a janela quando necessário e abrir diretamente a sessão correspondente.
- Som opcional, configurável globalmente e por sessão; permitir silenciar notificações sem perder o histórico.
- Diferenciar tarefa concluída, falha, cancelamento, aprovação pendente e processo interrompido. Aprovação pendente exige atenção e não representa conclusão.
- Emitir uma notificação por execução e tipo de evento, usando identificadores estáveis para evitar duplicação após reconexão ou reinício.
- Se várias sessões terminarem simultaneamente, preservar os eventos individuais na central; o sistema operacional pode agrupá-los.
- Evitar conteúdo sensível, código ou credenciais nas notificações externas; resumo detalhado somente dentro da aplicação.

#### 5.5.2 Detecção e entrega

O adaptador de cada agente deve converter sinais estruturados de término de turno ou resultado de execução em eventos normalizados. Não inferir sucesso por ausência de saída, tempo ocioso ou encerramento do processo isoladamente. Quando a ferramenta não fornecer sinal confiável, informar estado indeterminado e registrar a limitação; validar os mecanismos suportados por Claude Code e Codex durante a implementação.

Fluxo: adaptador do agente → evento de execução → atualização do estado da sessão → persistência e deduplicação da notificação → central interna e notificação nativa via processo principal do Electron. A entrega externa depende das permissões e configurações do sistema operacional; a central interna deve permanecer funcional mesmo quando as notificações nativas forem bloqueadas. No MVP, a aplicação deve permanecer em execução (inclusive minimizada); notificações com a aplicação totalmente encerrada dependem do daemon local previsto como evolução.

Exemplo: ao trabalhar em seis projetos, se o Claude Code terminar uma implementação no Projeto 03 enquanto o usuário conversa com o Codex no Projeto 01, o Octopus exibe “Projeto 03 — Claude Code: tarefa concluída”. O clique leva diretamente à área de trabalho do Projeto 03, sem interromper as demais sessões.

## 6. Requisitos funcionais

| ID | Requisito | Prioridade |
|---|---|---|
| RF01 | Cadastrar, editar e arquivar projetos locais. | MVP |
| RF02 | Detectar agentes instalados e verificar versões. | MVP |
| RF03 | Criar sessões independentes associadas a diretórios. | MVP |
| RF04 | Executar ao menos seis sessões simultâneas, sujeito a recursos e limites dos provedores. | MVP |
| RF05 | Transmitir saída incremental sem bloquear a interface. | MVP |
| RF06 | Alternar abas sem interromper processos. | MVP |
| RF07 | Persistir histórico, metadados e layout. | MVP |
| RF08 | Interromper execução de uma sessão sem afetar as demais. | MVP |
| RF09 | Exibir aprovações e permitir recusar operações suportadas. | MVP |
| RF10 | Exibir falhas, códigos de saída e estado real. | MVP |
| RF11 | Retomar sessões nativas quando houver suporte. | MVP |
| RF12 | Visualizar alterações Git e arquivos modificados. | MVP |
| RF13 | Abrir sessões em painéis divididos. | MVP |
| RF14 | Criar e administrar worktrees Git. | V1 |
| RF15 | Pesquisar e exportar conversas. | V1 |
| RF16 | Exibir métricas de recursos e consumo disponibilizado. | V1 |
| RF17 | Importar resumo autorizado de outra sessão. | V1 |
| RF18 | Integrar novos agentes por adaptadores. | V1 |
| RF19 | Integrar opcionalmente conhecimento do Axon. | Implementação inicial entregue; evolução contínua |
| RF20 | Orquestrar dependências e delegação entre agentes. | Futuro |

## 7. Ciclo de vida das sessões

```mermaid
stateDiagram-v2
    [*] --> Criada
    Criada --> Iniciando
    Iniciando --> Ociosa
    Iniciando --> Falhou
    Ociosa --> Executando: mensagem enviada
    Executando --> Aguardando_aprovacao
    Aguardando_aprovacao --> Executando: decisão do usuário
    Executando --> Ociosa: turno concluído
    Executando --> Interrompida: cancelamento
    Aguardando_aprovacao --> Interrompida: cancelamento
    Executando --> Falhou: erro
    Ociosa --> Encerrada
    Interrompida --> Iniciando: retomar se suportado
    Falhou --> Iniciando: tentar novamente
    Encerrada --> [*]
```

O estado de uma sessão é distinto do estado de um turno. Um turno concluído pode deixar a sessão ociosa e pronta para receber novas mensagens. Após reiniciar o aplicativo, sessões anteriores devem ser reconciliadas com os processos reais; não se deve mostrar uma execução ativa apenas porque o estado estava persistido.

## 8. Arquitetura proposta

Aplicação desktop local-first, com interface separada do gerenciamento de processos e persistência. A escolha inicial é Electron, React, TypeScript, Node.js e SQLite, por facilitar integração com processos locais e pseudo-terminais. Tauri é alternativa a avaliar caso consumo de memória seja prioritário.

```mermaid
flowchart TD
    UI[Interface React] --> IPC[IPC com contratos tipados]
    IPC --> SM[Gerenciador de sessões]
    SM --> PM[Supervisor de processos]
    SM --> DB[(SQLite local)]
    SM --> EV[Distribuidor de eventos]
    EV --> UI
    PM --> AC[Adaptador Claude Code]
    PM --> AO[Adaptador Codex]
    PM --> AX[Outros adaptadores]
    AC --> P1[Processo isolado por sessão]
    AO --> P2[Processo isolado por sessão]
    AX --> P3[Processo isolado por sessão]
    P1 --> D1[Projeto A]
    P2 --> D2[Projeto B]
    P3 --> D3[Projeto C ou worktree]
    SM --> GIT[Serviço Git]
    SM --> SEC[Políticas e credenciais]
```

| Componente | Responsabilidade |
|---|---|
| Interface | Renderização, mensagens, abas, layout e comandos do usuário. |
| IPC | Comunicação validada entre interface e processo principal. |
| Gerenciador de sessões | Identidade, estados, configurações e ciclo de vida. |
| Supervisor de processos | Inicialização, entrada/saída, cancelamento e encerramento. |
| Adaptadores | Traduzir comandos e eventos específicos de cada ferramenta. |
| Distribuidor de eventos | Ordenar e encaminhar eventos por sessão. |
| Persistência | Histórico, projetos, preferências e metadados. |
| Serviço Git | Status, diff, branches e worktrees. |
| Segurança | Validação de diretórios, políticas e acesso a credenciais. |

Não é necessário Kubernetes, Redis, servidor remoto ou banco vetorial para o MVP. A execução local refere-se à aplicação e aos processos; os provedores de IA podem transmitir dados para seus próprios serviços conforme configuração e contrato.

## 9. Integração com agentes

### 9.1 Estratégia

Usar preferencialmente interfaces oficiais de integração de cada agente (CLI, SDK ou protocolo estruturado) quando disponíveis. O adaptador deve declarar capacidades detectadas em tempo de execução: mensagens estruturadas, streaming, aprovação, retomada, cancelamento, uso de modelo e métricas. Não presumir que Claude Code e Codex tenham comandos ou capacidades idênticos.

Quando não houver interface estruturada adequada, utilizar pseudo-terminal (PTY) com visualização de terminal, sem inventar eventos de aprovação ou mensagens estruturadas a partir de texto ambíguo. Se uma capacidade não estiver disponível, a interface deve informar isso e oferecer o modo nativo quando seguro.

### 9.2 Contrato interno sugerido

```typescript
interface AdaptadorAgente {
  verificarDisponibilidade(): Promise<CapacidadesAgente>;
  iniciar(configuracao: ConfiguracaoSessao): Promise<ProcessoAgente>;
  enviarMensagem(sessaoId: string, mensagem: string): Promise<void>;
  responderAprovacao(sessaoId: string, solicitacaoId: string,
    decisao: 'aprovar' | 'recusar'): Promise<void>;
  cancelar(sessaoId: string): Promise<void>;
  encerrar(sessaoId: string): Promise<void>;
  retomar?(configuracao: ConfiguracaoSessao): Promise<ProcessoAgente>;
}
```

Contrato conceitual: os tipos auxiliares serão definidos na implementação. Métodos indisponíveis devem retornar erro de capacidade não suportada, nunca simular sucesso.

### 9.3 Autenticação

Utilizar autenticação oficial da ferramenta, credenciais existentes autorizadas pelo usuário ou API key quando o provedor suportar. Não capturar cookies, senhas ou tokens de sessão de aplicativos web, nem contornar limites comerciais. Armazenar segredos somente no cofre do sistema operacional; não persistir chaves no SQLite ou nos logs.

### 9.4 Retomada e continuidade

Guardar o identificador nativo de sessão quando disponível. Retomar via mecanismo oficial. Se não houver suporte, reabrir histórico local e oferecer criação de nova sessão com resumo autorizado; não alegar que a memória interna do modelo foi recuperada.

## 10. Paralelismo e isolamento

Cada execução terá identificador, diretório de trabalho, fluxo de eventos, processo e configuração próprios. O supervisor controla o ciclo de vida da árvore de processos e mantém uma fila quando o limite configurado é atingido. O padrão inicial proposto é seis agentes ativos, ajustável pelo usuário.

- Executar comandos com executável e argumentos separados, evitando interpolação em shell.
- Utilizar diretório de trabalho absoluto, canonicalizado e validado.
- Não compartilhar histórico entre sessões automaticamente.
- Aplicar limites de buffer, persistência incremental e contrapressão de eventos.
- Diferenciar cancelamento do turno e encerramento da sessão conforme capacidade do agente.
- Tratar encerramento gracioso, seguido de término forçado quando necessário, com aviso sobre operações pendentes.
- Não reenviar prompts automaticamente após falha ambígua, evitando duplicidade de ações.

Processos separados e diretórios de trabalho distintos não constituem sandbox de segurança. Para restringir acesso efetivamente, usar mecanismos de sandbox do agente ou isolamento do sistema operacional, quando disponíveis, e informar ao usuário a política efetiva. Sessões com acesso amplo devem ser sinalizadas.

### 10.1 Concorrência no mesmo repositório

Permitir várias sessões no mesmo projeto e diretório, incluindo Claude e Codex simultâneos, com histórico, configuração e processo independentes. O limite geral é de seis execuções simultâneas. Os arquivos da pasta são compartilhados entre essas sessões; worktrees dedicadas são uma opção para isolar alterações. A worktree deve usar branch própria, criada com autorização, e preservar alterações não commitadas do diretório original. Não realizar merge, push, reset destrutivo ou exclusão de worktree automaticamente. Exibir diff e permitir revisão antes de integração.

### 10.2 Encerramento da aplicação

No MVP, fechar a aplicação com execuções ativas deve solicitar confirmação e permitir cancelamento ou manter a aplicação aberta. Execução em segundo plano após fechamento completo é uma evolução que exige daemon dedicado e reconexão confiável. Minimizar a janela não deve interromper sessões.

## 11. Modelo de dados local

SQLite com migrações versionadas, chaves estrangeiras habilitadas, transações, índices e modo WAL quando apropriado. IDs em UUID; timestamps em UTC, apresentação no fuso local. Colunas em português e snake_case. Como o armazenamento é transacional e não um lakehouse, não se aplicam camadas bronze, silver e gold.

| Tabela | Campos principais |
|---|---|
| tb_app_workspace | workspace_id, nome, criacao_timestamp, atualizacao_timestamp |
| tb_app_projeto | projeto_id, workspace_id, nome, caminho_diretorio, repositorio_url, arquivado, criacao_timestamp |
| tb_app_agente | agente_id, nome, executavel, versao, capacidades_json, ativo |
| tb_app_sessao | sessao_id, projeto_id, agente_id, nome, caminho_execucao, branch_git, sessao_externa_id, estado, politica_aprovacao, criacao_timestamp, atualizacao_timestamp |
| tb_app_execucao | execucao_id, sessao_id, estado, inicio_timestamp, fim_timestamp, codigo_saida, erro |
| tb_app_mensagem | mensagem_id, sessao_id, execucao_id, papel, conteudo, sequencia, criacao_timestamp |
| tb_app_evento | evento_id, sessao_id, execucao_id, tipo, dados_json, sequencia, criacao_timestamp |
| tb_app_aprovacao | aprovacao_id, sessao_id, execucao_id, solicitacao_externa_id, descricao, estado, decisao_timestamp |
| tb_app_preferencia | preferencia_id, chave, valor_json, atualizacao_timestamp |

Relacionamentos: workspace 1:N projeto; projeto 1:N sessão; agente 1:N sessão; sessão 1:N execução, mensagem, evento e aprovação. Identificadores externos, branch, código de saída e fim de execução podem ser nulos quando ainda inexistentes ou não aplicáveis. Campos obrigatórios devem ser validados antes da gravação. Índices recomendados: sessão por projeto e estado; execução por sessão e início; eventos e mensagens por sessão e sequência. Sequências únicas por sessão e fluxo permitem reordenação e deduplicação.

## 12. Estrutura de código proposta

```text
octopus/
├── apps/desktop/
│   ├── main/                  # Processo principal Electron
│   ├── preload/               # Ponte IPC restrita
│   └── renderer/              # React e componentes visuais
├── packages/
│   ├── core/                  # Domínio e regras de sessão
│   ├── contracts/             # Tipos, esquemas e eventos
│   ├── agents/
│   │   ├── claude/
│   │   ├── codex/
│   │   └── terminal/
│   ├── processes/             # Supervisor e PTY
│   ├── persistence/           # SQLite e repositórios
│   ├── git/                   # Diff e worktrees
│   └── security/              # Validações e políticas
├── migrations/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── docs/
└── README.md
```

Regras: funções pequenas, contratos tipados, responsabilidades separadas, validação de entrada e saída, tratamento explícito de nulos e erros, consultas SQL com colunas explícitas e parametrização. O núcleo não deve depender de React ou dos SDKs específicos de provedores.

## 13. Eventos e IPC

Eventos internos sugeridos: `sessao.criada`, `sessao.estado_alterado`, `execucao.iniciada`, `mensagem.delta`, `mensagem.concluida`, `ferramenta.iniciada`, `aprovacao.solicitada`, `aprovacao.respondida`, `execucao.concluida`, `execucao.falhou`, `execucao.cancelada`.

Envelope conceitual:

```json
{
  "evento_id": "uuid",
  "sessao_id": "uuid",
  "execucao_id": "uuid",
  "tipo": "mensagem.delta",
  "sequencia": 42,
  "criacao_timestamp": "2026-01-01T12:00:00Z",
  "dados": { "conteudo": "Trecho incremental da resposta" }
}
```

A interface deve receber apenas canais IPC permitidos e payloads validados. Não disponibilizar execução arbitrária de shell ao renderer. Eventos devem ser associados à sessão no supervisor, não pelo conteúdo textual produzido pelo agente. Persistir mensagens consolidadas e eventos essenciais; limitar retenção de logs verbosos.

## 14. Segurança e privacidade

- Electron com context isolation, sandbox do renderer, Node integration desabilitada e política de conteúdo restritiva.
- Renderizar Markdown sem HTML arbitrário; validar links e bloquear conteúdo ativo.
- Autorização explícita para operações sensíveis conforme mecanismos oficiais do agente.
- Proteger arquivos fora do escopo e caminhos com links simbólicos conforme política efetiva.
- Não transmitir arquivos ou histórico adicional entre agentes sem consentimento.
- Evitar registrar segredos; permitir apagar e exportar histórico local.
- Informar que excluir histórico local não necessariamente exclui dados retidos pelo provedor.
- Não executar comandos oriundos de mensagens ou arquivos como instruções privilegiadas do aplicativo.
- Atualizações assinadas, dependências verificadas e credenciais protegidas pelo sistema operacional.
- Exibir claramente se uma sessão está sem sandbox ou com permissões amplas.

## 15. Requisitos não funcionais e observabilidade

Metas propostas para validar em ambiente de referência (16 GB RAM, SSD, seis agentes simulados e depois agentes reais):

| Indicador | Meta inicial |
|---|---|
| Alternância de abas | p95 inferior a 200 ms |
| Propagação local de eventos até a UI | p95 inferior a 250 ms sob carga de teste |
| Concorrência | Seis sessões sem bloqueio da interface |
| Recuperação | Histórico confirmado preservado após reinício |
| Isolamento | Nenhum evento entregue à sessão incorreta nos testes |
| Compatibilidade | Windows e macOS inicialmente; Linux após validação |

São metas, não benchmarks realizados. Latência do modelo e limites do provedor ficam fora das metas locais. Medir CPU/RAM do aplicativo e processos filhos quando o sistema permitir, quantidade de sessões, duração, falhas, códigos de saída, filas e eventos descartados. Logs estruturados devem conter identificadores de correlação sem conteúdo de prompt por padrão.

## 16. Plano de implementação

| Fase | Entregas | Critério de saída |
|---|---|---|
| 0 — Prova técnica | Validar integração oficial, PTY, streaming e cancelamento nos dois agentes. | Executar dois agentes reais em diretórios independentes. |
| 1 — Fundação | Desktop, IPC, SQLite, cadastro de projetos e supervisor. | Criar e recuperar sessões simuladas. |
| 2 — Agentes | Adaptadores Claude e Codex, eventos e autenticação. | Enviar mensagens e acompanhar respostas reais. |
| 3 — Interface | Abas, chat/terminal, painéis divididos e notificações. | Acompanhar seis sessões concorrentes. |
| 4 — Segurança e Git | Aprovações, diff, políticas, cancelamento e persistência robusta. | Passar testes de isolamento e operações sensíveis. |
| 5 — V1 | Worktrees, busca, exportação, métricas e empacotamento. | Distribuir instalação testada nas plataformas alvo. |
| 6 — Evolução | Integração Axon, daemon opcional e orquestração. | Definir contratos e validar benefícios separadamente. |

### 16.1 Backlog prioritário do MVP

- [x] Criar projeto desktop e contratos IPC.
- [x] Implementar banco local, migrações e repositórios.
- [x] Cadastrar projetos e validar diretórios.
- [x] Detectar ferramentas instaladas e capacidades.
- [x] Implementar supervisor com agente simulado.
- [ ] Validar adaptadores reais Claude Code e Codex.
- [x] Implementar eventos e streaming por sessão (validado com agente simulado).
- [x] Criar abas e visualizações divididas (dois painéis).
- [ ] Implementar persistência e retomada condicional.
- [x] Implementar aprovação, cancelamento e tratamento de erros (fluxos básicos pelos protocolos oficiais; validação ampliada em andamento).
- [ ] Implementar status e diff Git.
- [ ] Validar seis sessões, segurança e recuperação de falhas.

## 17. Estratégia de testes e critérios de aceite

| Cenário | Resultado esperado |
|---|---|
| Seis agentes ativos | Cada sessão apresenta somente seus eventos; interface continua responsiva. |
| Alternar abas | Execuções continuam sem reinicialização. |
| Tarefa finalizada em outra aba ou com janela minimizada | Evento persistido, indicador não lido e tentativa de entrega nativa; clique abre a sessão correta. |
| Seis tarefas terminam simultaneamente | Seis eventos individuais registrados, sem duplicação ou perda. |
| Agente aguarda aprovação ou encerra inesperadamente | Notificação de atenção ou falha, nunca de sucesso indevido. |
| Notificações nativas bloqueadas | Histórico e indicadores internos permanecem disponíveis. |
| Agente não instalado | Mensagem clara e orientação para instalação oficial. |
| Diretório inválido | Sessão não inicia; erro explícito. |
| Cancelar uma sessão | Outras sessões não são afetadas. |
| Aprovação pendente | Operação fica pendente até decisão explícita, quando suportada. |
| Dois agentes no mesmo diretório | Conflito de escrita bloqueado ou isolamento efetivo aplicado. |
| Falha de rede/provedor | Erro visível e histórico preservado; sem reenvio silencioso. |
| Reiniciar aplicativo | Histórico reaparece; estados são reconciliados. |
| Retomada indisponível | Interface informa limitação e oferece nova sessão. |
| Saída muito volumosa | Backpressure e limites protegem a interface. |
| Credenciais nos logs | Testes verificam ausência de segredos em armazenamento e diagnóstico. |
| Conteúdo malicioso no chat | Não executa código no renderer nem aciona IPC privilegiado. |

Usar testes unitários para estados e validações, integração para SQLite/processos/PTY, testes de contrato por adaptador e testes E2E para navegação, aprovações e concorrência. Utilizar agentes simulados para CI determinística e testes reais opcionais em ambiente autorizado.

## 18. Evolução futura

- Worktrees automáticas com revisão de merge.
- Templates de sessão por projeto e comandos reutilizáveis.
- Daemon local para continuidade após fechar a interface.
- Integração opcional com Axon para busca semântica e grafo de código, sempre delimitada ao projeto autorizado.
- Delegação de tarefas entre agentes com dependências explícitas, orçamento e revisão humana.
- Painel de produtividade, métricas reais de uso e limites de custo.
- Suporte a agentes locais, ambientes remotos e containers mediante autenticação e políticas próprias.
- Sincronização criptografada opcional, sem abandonar o modo local-first.

## 19. Riscos e decisões pendentes

| Risco | Mitigação |
|---|---|
| Mudanças nas ferramentas de IA | Adaptadores versionados e testes de contrato. |
| Limites de assinatura, API ou concorrência | Detectar erros e respeitar limites oficiais; permitir fila. |
| Consumo elevado de RAM | Limite ajustável, monitoramento e virtualização de listas. |
| Conflitos de arquivos | Tarefas em arquivos distintos, worktrees opcionais e revisão Git. |
| Acesso indevido a dados locais | Sandbox efetiva, escopo de diretórios, aprovação e cofre de credenciais. |
| Perda de contexto | Persistência local e retomada nativa quando disponível. |
| Eventos não estruturados | Modo terminal e indicação transparente de capacidades. |

Decisões assumidas para esta especificação: aplicativo desktop local-first, stack Electron/React/TypeScript/SQLite, interface em português, seis sessões como meta inicial e suporte inicial a Windows/macOS. A implementação 0.1.0 adota essa stack e foi validada inicialmente no Windows com agentes simulados e teste desktop E2E. A integração autenticada, as capacidades de retomada/aprovação e os limites comerciais de cada versão de Claude Code e Codex ainda precisam ser verificados na prova técnica. As metas de desempenho e a compatibilidade com macOS ainda não foram aferidas.

## 20. Definição de sucesso

O MVP será considerado funcional quando o usuário puder abrir o Octopus, cadastrar projetos locais, iniciar sessões independentes de Claude Code e Codex, acompanhar seis atividades em paralelo, alternar entre elas sem interromper o trabalho, responder a aprovações suportadas, visualizar alterações Git e recuperar o histórico após reiniciar o aplicativo.

A essência do Octopus é permitir que uma pessoa administre várias frentes de desenvolvimento assistido por IA por meio de uma única central, sem perder controle sobre contexto, arquivos e decisões.
