# Integração Axon + Octopus

O Octopus consulta a biblioteca Axon instalada no Python local, prepara um pacote limitado de contexto e o encaminha ao adaptador escolhido. Com **Usar automaticamente ao enviar**, a consulta e o envio acontecem sem uma etapa de revisão; desmarque a opção para revisar cada pacote. Claude Code e Codex também podem consultar símbolos durante tarefas no modo automático, dentro do escopo da sessão e das permissões escolhidas.

```mermaid
flowchart LR
    U[Mensagem do usuário] --> O[Octopus]
    O --> A[Axon local do projeto]
    A --> P[Pacote limitado de código e decisões]
    P --> M{Modo escolhido}
    M --> R[Revisão manual]
    M --> C[Envio automático ao agente]
    R --> C
    C --> H[Contexto registrado no histórico local]
```

## Uso

1. Abrir a sessão do projeto e expandir **Axon**, no menu da caixa de mensagem.
2. Conferir a disponibilidade da biblioteca e do índice.
3. Se necessário, clicar em **Criar índice** ou **Atualizar índice**. O Octopus não indexa todos os projetos automaticamente.
4. Ativar **Usar Axon nesta sessão**. Decisões anteriores podem ser incluídas por uma opção separada.
5. Deixar **Usar automaticamente ao enviar** marcado para consultar e enviar diretamente. O agente poderá fazer buscas adicionais durante a tarefa.
6. Para revisar antes de enviar, desmarcar essa opção e usar **Prévia do contexto** ou enviar a mensagem para abrir a revisão; confirmar **Enviar com contexto Axon**. Voltar à mensagem não inicia nenhum agente.

Sessões isoladas usam o índice da própria pasta. Se o Axon estiver habilitado e o novo worktree ainda não tiver índice, a preparação do contexto cria esse índice. Decisões da pasta original não são copiadas automaticamente. A busca durante uma tarefa consulta o índice; não grava decisões nem reindexa a cada busca.

Se não houver resultado relevante, a prévia informa isso e permite enviar sem contexto adicional. Se o Axon estiver habilitado e a consulta falhar, o envio é bloqueado com erro explícito; não existe fallback silencioso. É possível desativar o Axon para enviar normalmente.

## Dependências e escopo

- A ponte Python roda em processo separado, com `-I -B -X utf8`, sem shell e sem buscar módulos no diretório do projeto.
- O Python encontrado no PATH deve ter o pacote `axon` instalado. A integração foi validada com o Axon local 0.1.0 em Python 3.12.
- O caminho de projeto vem da sessão validada no processo principal, nunca de comandos arbitrários fornecidos pelo renderer.
- Cada consulta abre exclusivamente `<projeto>/.axon/axon.db` em modo SQLite somente leitura, com `query_only` e transação de leitura.
- O construtor normal do Store do Axon não é utilizado nas consultas, porque ele pode criar tabelas e executar migrações. Os métodos de busca do Axon são usados por uma instância com conexão somente leitura.
- A busca de código usa o mecanismo híbrido existente do Axon: texto e vetores locais por hashing. As decisões usam FTS para evitar a geração de cache de vetores durante uma leitura.
- Não se utiliza automaticamente um índice de pasta-pai. Cadastrar explicitamente um hub como projeto significa escolher o escopo inteiro desse hub.
- O retorno de caminhos absolutos, travessias `..`, índices externos por links e fontes que resolvam fora da pasta é bloqueado.
- Arquivos de código são comparados por hash com o índice antes de fornecer os trechos. Arquivos alterados são omitidos com aviso; parsing parcial também gera aviso.
- A indexação explícita usa o indexador do Axon e escreve em `.axon`. A ponte faz uma verificação de escopo e recusa links de diretório não ignorados antes da varredura. Não modifica `.mcp.json`, hooks ou perfis pessoais dos agentes.

## Contexto revisado

O pacote pode conter até quatro símbolos, com até 25 linhas e 1.600 caracteres por trecho, chamadores e chamadas locais. Quando autorizado, inclui até duas decisões ativas, com limites próprios de título, descrição e justificativa. Interações de chat e decisões substituídas são excluídas.

O tamanho final, incluindo o JSON de contexto, é limitado a 12.000 unidades de texto medidas pelo JavaScript (`string.length`). A interface mostra esse valor como caracteres. Ele não é a contagem de tokens do modelo.

Cada prévia tem identificador aleatório, é vinculada à sessão, à pasta, à mensagem e à escolha de incluir decisões, expira em cinco minutos e pode ser usada em um único envio. Trocar a configuração ou atualizar o índice invalida as prévias correspondentes. O conteúdo é um retrato da consulta naquele momento; o envio não faz uma segunda busca diferente da prévia aprovada.

O texto de contexto é separado do pedido e identificado como dados, sem autoridade de instruções de sistema. O renderer o apresenta como texto, sem interpretar HTML. Os padrões de mascaramento do Axon são aplicados aos trechos e decisões; a revisão permanece necessária para conteúdos sensíveis que esses padrões não reconheçam.

O histórico armazena o pedido original, o contexto aprovado como uma mensagem própria e a resposta do agente. A integração não importa conversas antigas do Axon, não sincroniza memórias entre projetos e não registra automaticamente novas decisões no Axon.

## Persistência e operação

A migração `002_axon.sql` acrescenta `axon_ativo` e `axon_decisoes` às sessões, ambos desligados por padrão. O histórico anterior é preservado. A migração do esquema anterior e a persistência das opções foram testadas.

Consultas têm limite de 25 segundos; indexações, 120 segundos. A saída de transporte é limitada a 256 KB. A interface impede atualizar o índice durante uma execução na mesma pasta. Encerrar o aplicativo durante uma atividade Axon entra na confirmação de saída e termina os processos da ponte.

## Validação

- Busca com a biblioteca Axon real sobre índices temporários locais.
- Consulta de metadados e recuperação de símbolos no Data Planning existente, sem reindexar esse projeto e sem chamar provedores.
- Ausência de mudanças no arquivo do banco durante consultas de contexto e decisões.
- Isolamento de projeto, recusa de índice-pai, links de índice externos e metadados de caminho maliciosos.
- O teste de link de arquivo depende de permissão do Windows; neste ambiente, esse subcaso não pôde criar o link. O bloqueio do índice por junction e das travessias em metadados foi validado.
- Exclusão de conversas e decisões substituídas; inclusão de decisões somente quando selecionada.
- Bloqueio de envio sem prévia, de prévia pertencente a outra sessão/mensagem e de reutilização do mesmo identificador.
- Envio ao processo do mesmo texto aprovado, preservando separadamente a mensagem original no banco.
- E2E Electron: criar índice pela interface, ativar Axon, revisar, voltar sem enviar, confirmar envio, restaurar histórico e desligar a integração.

Os testes de envio usam um agente simulado e não chamam Claude/Codex autenticados. A biblioteca Axon é uma dependência opcional: testes de integração específicos são marcados como não executados quando ela não estiver instalada. Não há medição de economia de tokens nesta entrega.

## Limites atuais

O contexto é anexado novamente a cada turno em que o usuário o aprovar; ainda não existe deduplicação automática entre turnos. A captura de novas decisões, a gravação de conversas do Octopus no Axon, o acesso MCP interativo pelos agentes e o agrupamento de vários projetos em um contexto autorizado são evoluções separadas.
