# Octopus

Central desktop local para sessões independentes de agentes de IA. Consulte o [manual de instalação](../README.md) e a [especificação](../Octopus.md). Os comandos de desenvolvimento abaixo devem ser executados na raiz do código-fonte.

## Executar

Requer Node.js 24 ou superior e npm. No PowerShell:

```powershell
cd C:\Octopus
npm install
npm run dev
```

Para executar a versão compilada:

```powershell
npm run build
npm start
```

`dev` recompila main/preload ao iniciar e atualiza a interface via Vite. Mudanças em main/preload exigem reiniciar o comando. O aplicativo desktop é necessário: abrir a URL do Vite diretamente não disponibiliza os serviços locais.

O terminal informa a compilação, a disponibilidade da interface e a abertura da janela desktop. No Windows, o Electron é iniciado com a janela visível. Se a inicialização falhar (por exemplo, porta 5173 ocupada), a causa aparece no terminal.

Em redes corporativas que usam o cofre de certificados do Windows, use `$env:NODE_USE_SYSTEM_CA = '1'` antes de instalar. O Electron baixa seu binário oficial no primeiro uso. A validação de certificados deve permanecer habilitada.

## Primeira utilização

1. Adicione um projeto indicando uma pasta local de confiança.
2. Crie uma sessão com o **Agente simulado** para experimentar sem consumo de IA.
3. Envie uma mensagem e observe o resultado, o histórico e a notificação de conclusão. Agentes reais mostram o resultado final, com comandos e saídas recolhidos em **Ações executadas**.
4. Crie outras sessões e ative a visualização dividida. Fechar uma aba apenas oculta a conversa; o processo continua.
5. Para usar um agente real, instale e autentique a CLI oficial, reabra o Octopus e escolha Codex ou Claude Code.

O app não faz login nem armazena chaves. Os agentes reais utilizam a autenticação configurada em suas próprias ferramentas. Prompts e contexto acessado pelo agente podem ser enviados ao provedor configurado.

## Entrega atual — código-fonte 1.2.0

- Cadastro e arquivamento de projetos, com caminhos absolutos validados e resolução de links simbólicos.
- Detecção de executáveis e verificação das opções exigidas pelas CLIs locais.
- Sessões independentes e até seis processos concorrentes; o sétimo envio é recusado com mensagem explícita.
- Agente simulado executado em um processo filho real, com streaming determinístico.
- Claude Code pelo Agent SDK oficial e Codex pelo app-server, com streaming, término estruturado, retomada nativa e aprovações.
- Modelo, esforço e política de execução configuráveis por sessão; identificação do modelo informado pela ferramenta.
- Respostas em Markdown com títulos, listas, tabelas, código inline e blocos de código com cópia.
- Histórico em SQLite, migração versionada, transações, WAL, checkpoints incrementais de respostas e reconciliação após reinício.
- Abas persistentes, duas conversas lado a lado, busca de projetos/sessões, cópia de mensagens e temas claro/escuro.
- Renomeie uma sessão pelo lápis ao lado do nome no cabeçalho da conversa. O novo nome aparece na aba e na lista, preservando o histórico e a retomada do agente.
- Projetos recolhíveis mesmo sem sessões; largura da lista ajustável por arraste ou setas do teclado. As preferências são persistidas.
- Modelo, esforço, permissões e Axon em menus dentro da caixa de mensagem. Rascunhos permanecem na memória ao alternar abas.
- Consumo de tokens por execução/sessão, filtros por período/projeto/agente e limite mensal opcional para novos envios.
- Painel **Localhost**: portas TCP/processos do Windows, cadastro por projeto, iniciar/parar/reiniciar processos próprios, verificação HTTP e logs locais.
- Ícone nativo e favicon com a marca Octopus; remoção da identificação visual de preview.
- Cancelamento da árvore de processos, encerramento da sessão e confirmação ao sair durante execuções.
- Central persistente de notificações, deduplicação por execução/tipo, indicadores não lidos e tentativa de entrega nativa com clique para abrir a sessão.
- Silenciamento de notificações por sessão e som opcional nas notificações do sistema.
- Consulta de branch, arquivos alterados e diff; em sessões isoladas, inclui commits da sessão ainda não integrados e mudanças rastreadas no staging/árvore de trabalho.
- Preload restrito, IPC validado, renderer isolado e sem Node.js, bloqueio de navegação e de novas janelas.
- Axon com contexto automático ou revisão manual, decisões opcionais e busca durante a tarefa. Índices de worktrees são independentes.
- Perfis rápidos de modelo, ferramentas CLI nativas e servidores iniciados pelo gerenciador Localhost que permanecem ativos após a resposta.
- Branch/worktree por sessão Git, fila de integração por repositório, testes em candidato separado e resolução de conflitos com revisão antes de aplicar. Pastas sem Git permitem uma execução por vez em diretórios sobrepostos.

O fluxo completo está nos manuais de [desenvolvimento](fluxo-desenvolvimento.md) e [isolamento e integração](isolamento-e-integracao.md). Projetos Git precisam de commit inicial e checkout original limpo para preparar os ambientes. Não são copiados ambientes virtuais, dependências ou arquivos ignorados entre sessões.

## Modelo, esforço e permissões

Na criação de uma sessão real, ou no seletor de modelo dentro da caixa de mensagem (**Configurar agente**), escolha o modelo, o esforço e a política de execução. As configurações são persistidas por sessão e podem ser alteradas entre tarefas.

Os modelos e os esforços vêm do catálogo da ferramenta instalada. No Claude, Haiku é a opção de tarefas simples, Sonnet de uso geral e Opus de tarefas complexas; não há preços fixos ou previsão de cobrança na interface. Modelos que não oferecem seleção de esforço deixam esse campo no padrão. Identificadores personalizados também podem ser informados; sua disponibilidade será validada pelo provedor ao executar.

| Modo | Comportamento |
|---|---|
| Somente leitura | Claude recebe apenas Read/Glob/Grep. Codex recebe sandbox de leitura. |
| Pedir aprovação | Habilita edição e comandos. Claude encaminha solicitações de Edit/Write/Bash ao Octopus; Codex utiliza a política nativa `untrusted` com revisão pelo usuário. Leituras e operações permitidas pela ferramenta podem executar sem pergunta. |
| Executar direto | Claude aceita edições e autoriza suas solicitações de ferramentas sem uma pergunta no Octopus. Codex usa escrita no projeto com política `never`; pedidos fora dessa política são recusados. Políticas administrativas das ferramentas continuam valendo. |

**Claude não tem sandbox do sistema operacional nesta integração.** Os modos com escrita habilitam edição e comandos; a interface mostra essa condição. Novas sessões reais usam **Executar direto**. Sessões existentes conservam a política escolhida; se estiverem em leitura, use **Permitir edições e comandos** ou altere o modo no menu do agente.

Quando uma aprovação é necessária, a sessão mostra a operação e os botões **Aprovar operação** e **Recusar**. Cada decisão vale para aquela solicitação; não cria uma regra permanente. Enquanto espera, as outras sessões continuam normalmente. Cancelar ou reiniciar o aplicativo cancela aprovações pendentes, sem interpretá-las como aceitas.

O menu de modelo mostra **Último modelo informado** com o identificador recebido na execução; as respostas também guardam esse identificador quando disponível. Conversas antigas sem esse metadado não têm modelo inferido. O modelo solicitado e o modelo efetivamente informado são dados separados.

Os textos novos do Claude recebem separadores entre mensagens de progresso. O Markdown também é aplicado às respostas antigas. HTML ativo e imagens remotas não são carregados; links HTTP/HTTPS abrem externamente somente pelo clique do usuário. Nenhum comando de um bloco de código é executado pelo renderer.

## Axon dentro do Octopus

O Octopus usa a biblioteca Python do Axon já instalada na máquina, sem depender dos MCPs ou hooks do Claude/Codex. É necessário que o comando `python`/`python3` no PATH consiga importar o pacote `axon`.

1. Abra uma sessão e clique em **Axon**, na barra dentro da caixa de mensagem.
2. Confira o índice do projeto. Use **Criar índice** se ele não existir, ou **Atualizar índice** quando necessário. Essas ações escrevem na pasta `.axon`.
3. Marque **Usar Axon nesta sessão**. A opção começa desligada, inclusive em sessões existentes.
4. Se desejar recuperar decisões, marque **Incluir decisões anteriores deste projeto**, também desligada por padrão.
5. Escreva a tarefa e envie. O Octopus abre a prévia dos símbolos, trechos e decisões recuperados.
6. Revise e clique em **Enviar com contexto Axon**. O conteúdo aprovado fica registrado no histórico da execução.

A consulta usa apenas o índice da pasta cadastrada, sem adotar automaticamente o índice de uma pasta-pai. Até quatro símbolos, duas decisões e 12.000 caracteres podem ser anexados. Arquivos alterados desde a indexação são omitidos com aviso. Conversas antigas não são importadas. O índice é consultado em modo somente leitura; a atualização ocorre apenas pelo botão correspondente.

O agente simulado também permite testar esse fluxo sem chamar provedores. Para agentes reais, o contexto aprovado é enviado ao provedor junto com a mensagem. A interface mostra caracteres, sem alegar economia ou contagem de tokens. O contexto é preparado novamente a cada envio com Axon ativado; não existe deduplicação automática entre turnos nesta etapa.

Detalhes de funcionamento, limites e testes em [docs/axon-integracao.md](docs/axon-integracao.md).

## Localhost e servidores locais

Clique em **Localhost**, ao lado de **Consumo**, para administrar os servidores locais sem sair da conversa.

- **Meus servidores:** cadastre nome, projeto, URL HTTP/HTTPS local, pasta de execução e comando de início. A pasta deve estar no projeto ou numa subpasta. **Buscar comandos do projeto** lê os scripts `dev`, `start`, `serve` e `preview` do `package.json` dessa pasta. Salvar não executa o comando; os cadastros não iniciam automaticamente ao abrir o Octopus.
- **Iniciar / Parar / Reiniciar:** controlam somente a árvore de processos iniciada por aquele cadastro nesta abertura do Octopus. Uma porta ocupada impede o início; nenhum processo alheio é encerrado. Edição e remoção ficam indisponíveis durante a execução. Remover o cadastro mantém os arquivos do projeto.
- **Logs:** mostram os últimos 64 KB de saída padrão/erros da execução atual, com cópia e atualização automática. Não são gravados em disco. Padrões conhecidos de credenciais são filtrados, sem garantia de remover todos os dados sensíveis; evite imprimir segredos.
- **Portas em uso:** inventário TCP do Windows, agrupado por porta e PID, com endereços de escuta, nome do processo, memória do processo, tempo ativo quando disponível e indicação de origem Octopus/externo. Há busca e opção de incluir portas abaixo de 1024. A memória por processo não deve ser somada entre várias portas do mesmo PID. Endereços de rede que não atendem em loopback não recebem atalho de localhost.
- **Encerrar:** na lista de portas, permite encerrar um processo externo após conferir nome, PID, memória e portas afetadas e confirmar **Encerrar processo**. A ação é forçada e pode perder trabalho não salvo. Encerra somente aquele processo; não termina sua árvore nem outros servidores. Um supervisor externo pode reiniciá-lo. Serviços do Windows e processos do Octopus/terminal de origem ficam protegidos; servidores próprios usam **Parar**. A identidade (PID e instante de criação) e a porta são verificadas novamente antes da ação, sem elevar permissões. Cancelar mantém o servidor ativo.

O painel atualiza enquanto estiver aberto. A verificação dos URLs cadastrados usa `HEAD`, sem credenciais e sem seguir redirecionamentos, e mostra código HTTP/latência. **Em escuta** indica a porta do processo; não comprova a saúde funcional do aplicativo. Processos descobertos em outras ferramentas são apenas consultados. Os atalhos HTTP das portas detectadas são sugestões e podem não corresponder ao protocolo real do serviço. HTTPS mantém a validação de certificados.

Use comandos que permaneçam em primeiro plano, como `npm run dev`, `python app.py` ou o executável do seu projeto. Caminhos com espaços aceitam aspas. O comando é separado em executável e argumentos, sem avaliar encadeamento `&&`, pipes ou redirecionamentos. Para múltiplas etapas, use um script do projeto. Wrappers `.cmd`/`.bat` no Windows usam argumentos literais com restrição a metacaracteres. Os comandos são código local executado com a sua conta e só iniciam por ação explícita.

Parar usa o encerramento da árvore de processos do Octopus; no Windows ele é forçado. Ao sair com servidores próprios ativos, a confirmação existente informa que eles serão interrompidos. O encerramento aguarda operações pendentes e não permite um início atrasado depois da saída. Cadastros são persistidos na migração `005_local_servers.sql`; PIDs não são retomados nem encerrados por identificadores antigos. Se houver queda abrupta do aplicativo, processos remanescentes podem aparecer como externos na próxima abertura.

A descoberta usa `Get-NetTCPConnection` e metadados de `Win32_Process`, sem ler linhas de comando ou variáveis de ambiente dos processos. Ela foi validada no Windows; esse inventário automático ainda não é oferecido em outros sistemas.

## Consumo de tokens

Clique em **Consumo** no topo para ver todo o workspace, ou no contador dentro da caixa de mensagem para filtrar a sessão. Há filtros de período, projeto e agente, totais de entrada/saída, cache e raciocínio quando informados, estimativas de custo disponibilizadas pela ferramenta e as 200 execuções mais recentes. Os totais incluem todos os resultados do filtro, mesmo quando a tabela está limitada a 200 linhas. Cache é parte da entrada e raciocínio é parte da saída; esses subtotais não são somados novamente.

O registro começa nas novas execuções. O histórico anterior e tarefas encerradas sem dados de uso aparecem como **Não informado**, sem estimar tokens por tamanho do texto. Os acumulados de sessões retomadas são diferenciados da base anterior; eventos repetidos substituem a medição da execução. Na primeira retomada de uma sessão sem base de medição, o turno disponível é marcado como parcial. Cancelamentos podem não produzir medição final. Atividades realizadas fora do Octopus não são sincronizadas: evite continuar o mesmo identificador nativo externamente durante a medição, pois os acumulados desse identificador podem incluir essa atividade.

O limite mensal se aplica ao workspace inteiro, no fuso de São Paulo. Selecione **Bloquear novos envios ao atingir o limite** para impedir novas tarefas reais quando o total registrado atingir o valor; tarefas já iniciadas continuam e podem ultrapassá-lo. Deixe o campo vazio para remover o limite. Essa configuração não modifica a cota da sua assinatura. O simulador não é contabilizado.

Custos em USD só aparecem quando a ferramenta os informa e são estimativas, sem representar a cobrança da assinatura. Referências dos protocolos: [contabilização no Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/cost-tracking) e [app-server Codex](https://developers.openai.com/codex/app-server). O painel não estima a economia causada pelo Axon.

Cliques na central ou em novas notificações nativas do aplicativo em execução abrem a sessão correspondente, restauram sua aba, expandem o projeto e limpam a busca que poderia escondê-lo. O histórico continua acessível se a sessão foi encerrada ou o projeto arquivado.

### Limites desta etapa

**Esta entrega é uma fundação funcional; o MVP completo ainda está em desenvolvimento.**

As políticas reais dependem do modo escolhido. Claude utiliza a CLI instalada pelo Agent SDK, com customizações e hooks locais desativados; o contexto Axon é preparado pelo próprio Octopus. Codex utiliza o app-server local e verifica a política efetiva retornada antes de enviar a tarefa. A integração depende das opções detectadas na versão instalada; wrappers `.cmd` no Windows ainda não são aceitos.

PTY/terminal interativo, fila de execução, worktrees administradas, grade de quatro/seis painéis, edição de projetos, exportação, busca de conteúdo das conversas e instalador ainda estão pendentes. Perguntas estruturadas complexas e elicitações de MCP não são suportadas pela tela de aprovação binária. Worktrees existentes podem ser cadastradas como projetos separados.

Um projeto pode ter várias sessões de Claude e Codex abertas e executando ao mesmo tempo, respeitando o limite geral de seis execuções. Cada sessão mantém seu histórico, modelo, permissões e identificador nativo. As sessões na mesma pasta compartilham os arquivos; use tarefas em arquivos distintos ou worktrees cadastradas separadamente quando precisar isolar alterações.

Codex e Claude transmitem deltas de texto. Somente eventos estruturados de resultado confirmam conclusão: código de saída zero sem resultado é exibido como falha de protocolo/estado indeterminado. Erros não provocam reenvio automático. Conclusão de turno não comprova, sozinha, a correção funcional da implementação feita pelo agente.

Os testes automáticos usam processos simulados e fixtures dos protocolos. Provas autenticadas adicionais no Windows confirmaram resposta do Codex e criação de arquivo após aprovação em ambos os agentes, sempre em diretórios temporários. Detalhes e limites estão em [docs/desenvolvimento.md](docs/desenvolvimento.md).

A entrega de notificações nativas depende do sistema operacional, das suas permissões e do registro do aplicativo. A central interna funciona independentemente da entrega nativa. O Octopus precisa permanecer em execução, inclusive minimizado. O som é solicitado ao sistema operacional; não há áudio próprio.

O histórico contém os prompts e respostas enviados explicitamente. Diagnósticos removem padrões comuns de credenciais; isso não é um filtro universal de informações sensíveis. Não envie segredos em conversas. O painel Git não exibe o conteúdo de arquivos novos nem o diff do staging. Consultas volumosas têm limite de 2 MB; a saída de um processo tem limite de 32 MB e cada resposta consolidada tem limite de 2 MB.

## Dados locais

O SQLite fica em `app.getPath('userData')/octopus.sqlite`, normalmente `%APPDATA%/Octopus` no Windows. Nenhum histórico é gravado neste repositório. Para desenvolvimento/testes isolados, defina `OCTOPUS_DATA_DIR` com um diretório absoluto antes de iniciar. Esta versão não oferece exclusão do histórico pela interface.

Após um encerramento inesperado, execuções persistidas como ativas são marcadas como interrompidas e nunca reenviadas. O app não reconecta a processos órfãos de uma falha do sistema; verifique esses processos antes de retomar.

## Verificação

```powershell
npm run check       # TypeScript, testes de domínio/integração e build
npm run test:e2e    # Janela Electron real, com dados temporários isolados
npm audit
```

Os testes não chamam provedores de IA. O teste desktop gera capturas em `test-results/`. A validação inicial é no Windows; macOS e Linux ainda precisam de validação própria.

Atalhos: `Ctrl N` cria sessão, `Ctrl 1` a `Ctrl 6` troca abas, `Ctrl Shift D` alterna a divisão, `Enter` envia e `Shift Enter` insere nova linha. No macOS, os atalhos também aceitam `Cmd`.

## Organização

```text
apps/desktop/main       Electron, IPC e notificações nativas
apps/desktop/preload    Ponte tipada sem execução arbitrária
apps/desktop/renderer   Interface React
packages/contracts     Contratos e esquemas de validação
packages/core          Ciclo de vida e isolamento de sessões
packages/agents        Detecção, argumentos e normalização de protocolos
packages/axon          Consulta e indexação local do Axon por projeto
packages/processes     Streaming e cancelamento de processos
packages/persistence   Repositórios SQLite
packages/security      Validação de diretórios e diagnósticos
packages/git           Consultas Git sem mutação
migrations             Migrações SQL versionadas
tests                  Domínio, integração e Electron E2E
```
