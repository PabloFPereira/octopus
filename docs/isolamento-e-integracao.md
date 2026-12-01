# Sessões isoladas e fila de integração — Octopus 1.2

## Desenvolver em paralelo

Sessões Claude/Codex de um projeto Git recebem automaticamente um `git worktree` e uma branch `octopus/<id-da-sessao>` antes do primeiro envio. Cada agente usa seus próprios arquivos; o checkout original continua na branch de destino. Também é possível clicar em **Ambiente e integrações → Preparar ambiente** antes de conversar.

O projeto precisa ter um commit inicial, uma branch de destino selecionada e o checkout original limpo. Se houver mudanças locais, o Octopus pede que sejam organizadas antes da preparação. Ele não faz stash, reset, commit inicial nem descarte automático na pasta original. Repositórios com submódulos são recusados nesta versão.

Sessões antigas mantêm mensagens, modelo e permissões. Ao isolar uma sessão antiga, a conexão nativa é reiniciada na nova pasta; um trecho limitado do histórico local acompanha a primeira tarefa no novo ambiente. O histórico completo continua disponível no chat.

Arquivos ignorados, ambientes virtuais, dependências instaladas e `.env` não são copiados ou ligados entre as sessões. O agente pode preparar dependências pela CLI no próprio ambiente. Axon usa um índice próprio na pasta da sessão e cria esse índice quando necessário ao preparar contexto; decisões do índice da pasta original não são copiadas automaticamente. Metadados `.axon` não entram no snapshot automático da integração.

Sem Git disponível, o Octopus mantém a pasta compartilhada e permite apenas uma execução de agente por vez em pastas iguais ou sobrepostas. Não apresenta essa situação como isolamento. Depois de inicializar/organizar Git por sua conta, **Verificar Git novamente** permite ativar os worktrees.

## Integrar alterações

1. Termine a tarefa e confira **Alterações Git**, incluindo arquivos novos e o `.gitignore`.
2. Abra **Ambiente e integrações** e configure comandos de validação, um por linha. O Octopus sugere `npm run check` ou `npm test` quando esses scripts existem. Inclua `npm ci` ou outra preparação se o teste precisar de dependências. Comandos são executados pela sua conta; nenhum comando é executado automaticamente só por abrir o aplicativo.
3. Clique em **Preparar integração**. Isso cria um commit local dos arquivos não ignorados da sessão e congela essa sessão enquanto a integração estiver pendente. Não faz push.
4. A fila, compartilhada por todos os projetos do mesmo repositório, processa uma integração por vez. Cria um terceiro worktree, combina o snapshot da sessão com o commit atual da branch de destino e executa as validações na pasta candidata. Projetos em subpastas são validados na subpasta correspondente.
5. Confira os arquivos, o diff, os comandos e suas saídas. Somente depois dos testes passarem aparece **Integrar em <branch>**. Esse botão aplica o candidato localmente e libera a próxima integração. Não publica nem faz deploy.

Falhas nos comandos, mudanças de código provocadas pela validação ou diferenças de whitespace detectadas por `git diff --check` impedem a aprovação. É necessário pelo menos um comando. A aplicação exige o mesmo candidato validado, a mesma origem, a branch de destino correta e o checkout original limpo.

Se o destino avançar depois da validação, o clique em integrar reconstrói o candidato, executa os testes novamente e exige uma nova revisão. Se a origem mudar externamente após o snapshot, cancele e prepare uma nova integração. O Octopus não usa resolução automática do tipo “sempre aceitar minha versão”.

## Conflitos

O Git combina automaticamente mudanças sem conflito textual. Quando existem conflitos, a fila para e a branch original permanece intacta. Abra o cartão da integração e escolha o arquivo. Você pode editar o conteúdo combinado ou selecionar explicitamente a versão do destino ou da sessão. Remoções também são respeitadas.

Depois de resolver todos os arquivos, clique em **Validar resolução**. Uma resolução feita por ferramentas externas na pasta candidata pode ser conferida em **Verificar resolução externa**, depois de os arquivos terem sido adicionados ao staging. A resolução vira um commit candidato, passa pelas validações e volta à revisão; só então pode ser integrada.

Uma combinação textual limpa e testes aprovados não provam que intenções de negócio incompatíveis foram reconciliadas. A revisão humana continua necessária para esse tipo de decisão.

## Falhas, cancelamento e recuperação

**Cancelar integração** libera a sessão e mantém branches, snapshots e candidatos para recuperação. **Reconstruir e validar** usa a configuração de comandos salva atualmente e cria um candidato novo sobre o destino mais recente; candidatos anteriores ficam preservados. Mudanças de código devem ser feitas na sessão depois de cancelar e antes de preparar outro snapshot.

Ao encerrar, o aplicativo interrompe os processos de validação próprios. Na próxima abertura, trabalhos incompletos ficam interrompidos e precisam de retomada explícita; trabalhos já aplicados são reconhecidos por ancestralidade Git. A fila não começa a executar comandos ao iniciar o aplicativo.

Os worktrees ficam em `%APPDATA%\Octopus\worktrees` e `%APPDATA%\Octopus\integrations`. Não são removidos automaticamente, mesmo ao encerrar uma sessão, para evitar perder mudanças. A remoção de ambientes antigos deve ser feita com as ferramentas Git depois de revisar e preservar o trabalho.

Limites: oito comandos por integração, cinco minutos por comando, 64 KB de saída recente, 300.000 caracteres no diff e dez tentativas por integração. Alterações maiores precisam ser divididas. A coordenação cobre sessões desta instalação; editores, scripts e outras ferramentas externas continuam sujeitos às verificações Git. Worktrees isolam arquivos de trabalho e compartilham metadados Git: não são uma barreira de segurança do sistema operacional. As permissões do agente continuam sendo as escolhidas no chat.

Referências: [Git worktree](https://git-scm.com/docs/git-worktree), [Git merge](https://git-scm.com/docs/git-merge) e [Git diff](https://git-scm.com/docs/git-diff).
