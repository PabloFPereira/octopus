# Desenvolvimento no Octopus 1.1

Este fluxo foi introduzido na versão 1.1 e está incluído no código-fonte 1.2. Consulte também o [manual de isolamento e integração](isolamento-e-integracao.md). A versão de cada instalador está indicada na página de Releases; atualizar o código não substitui binários já publicados.

## Usar no dia a dia

1. Abra uma sessão no projeto. Novas sessões usam **Executar direto**; sessões antigas conservam a permissão anterior. Se aparecer **Somente leitura**, clique em **Permitir edições e comandos** ou altere a política no menu do agente.
2. No menu de modelo, escolha **Rápido · Haiku**, **Equilibrado · Sonnet** ou **Profundo · Opus**, ou selecione o modelo e esforço manualmente. As sessões existentes conservam o modelo escolhido. Não existe garantia de latência ou preço fixo.
3. No menu **Axon**, crie/atualize o índice quando necessário, habilite o contexto e deixe **Usar automaticamente ao enviar** marcado. O código deste projeto pode ser enviado ao provedor. Desmarque essa opção para revisar cada pacote antes de enviar.
4. Descreva a tarefa e seu escopo, por exemplo: “Altere o cálculo, rode os testes e abra localmente. Não publique”. A CLI pode ler, editar, executar build, testes e comandos conforme a política escolhida.
5. O chat destaca o resultado final. **Ações executadas** expande comandos, arquivos, estados, código de saída e saída limitada. Comentários intermediários e blocos de raciocínio não são exibidos nem gravados como resposta. Respostas antigas permanecem no histórico original.

No modo direto, Claude usa as ferramentas nativas e executa sem aprovações, com as permissões da conta no computador; não possui sandbox do sistema operacional. Codex mantém escrita na sandbox do projeto, permite rede nesse modo e não pede aprovação. O modo de aprovação e o modo de leitura continuam disponíveis. Instruções administrativas das ferramentas permanecem aplicáveis.

## Axon durante a tarefa

O envio automático faz uma consulta local antes de iniciar a CLI e registra um resumo do contexto utilizado. Durante a execução, o agente também pode chamar uma busca Axon limitada ao projeto e às escolhas de inclusão de decisões. A consulta não atualiza o índice nem grava decisões. Fontes ainda precisam ser conferidas no disco; uma decisão antiga não prova que uma mudança está implementada.

A revisão manual continua disponível no menu e conserva o vínculo entre prévia, mensagem, sessão, diretório e decisões. Falhas da consulta automática são exibidas; não há substituição silenciosa por contexto de outro projeto.

## Servidores que permanecem ativos

O agente dispõe de uma ferramenta que executa o comando CLI pelo gerenciador **Localhost**, em uma pasta do projeto e em uma URL de loopback. O processo continua ativo depois que a CLI termina o turno. Nome, porta, logs e controles aparecem no painel existente. Um reinício por essa ferramenta só interrompe processos próprios do gerenciador; uma porta externa ocupada gera conflito e não é derrubada automaticamente.

A CLI recebe a orientação de verificar HTTP antes de dizer que uma URL está pronta. Um build concluído não prova que o servidor está acessível. A resposta da ferramenta inclui estado, HTTP e logs limitados. Ao sair do Octopus, a confirmação informa sobre os servidores próprios ativos.

Claude recebe as ferramentas em cada execução, inclusive ao retomar uma sessão. Novas sessões nativas do Codex registram os nomes das ferramentas dinâmicas para que sejam restaurados em retomadas; os callbacks conferem a configuração atual. Sessões Codex criadas antes da versão 1.1 continuam com o histórico nativo, mas precisam de uma nova sessão para obter essas ferramentas extras. A consulta Axon inicial e as ferramentas CLI usuais continuam disponíveis nas antigas.

## Implementação e verificação

- Claude continua sendo executado pela CLI oficial via Agent SDK. Carrega as instruções de projeto; hooks continuam desabilitados e os MCPs desta integração são explícitos e limitados ao projeto.
- Codex continua usando `app-server` por stdio. O envio não consulta mais `model/list` antes de cada tarefa e a retomada dispensa a transferência do histórico completo. Comentários são separados pela fase da mensagem; itens de raciocínio são ignorados.
- Atividades ficam na migração `006_execution_activity.sql`, com atualização por identificador, timestamps e histórico local. Saídas têm limite e mascaramento de padrões de credenciais. Uma interrupção não vira sucesso indevido.
- Cancelar durante a preparação Axon impede uma inicialização tardia da CLI. O gerenciamento de servidores continua independente do processo da conversa.
- A validação cobre protocolos, efeitos reais em processos temporários, aprovação/recusa, resultado final sem comentários, Axon automático/manual, persistência e interface. Também foi executado um teste isolado com cada CLI real: busca Axon, edição, comando de verificação e servidor persistente com HTTP 200 após a saída do agente.

Referências de protocolo: [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/permissions), [streaming Claude](https://code.claude.com/docs/en/agent-sdk/streaming-output) e [Codex app-server](https://developers.openai.com/codex/app-server/).
