<p align="center"><img src="assets/octopus-mark.svg" width="112" alt="Octopus: um polvo roxo" /></p>
<h1 align="center">Octopus</h1>
<p align="center"><strong>Menos janelas. Mais foco.</strong><br />Seus agentes de IA, projetos e servidores locais em um só aplicativo.</p>

Aplicativo desktop para Windows com sessões independentes de **Claude Code** e **Codex**, contexto **Axon** opcional, histórico local, acompanhamento de tokens e administração de localhost. Interface em português, com temas claro e escuro.

**Código-fonte 1.2.0:** sessões Git isoladas por worktree e branch, fila de integração com revisão, validações e resolução de conflitos. Veja o [manual de isolamento e integração](docs/isolamento-e-integracao.md). Os instaladores publicados nos links abaixo são da versão **1.0.0**; para usar as funcionalidades da 1.2.0, execute ou compile o código-fonte conforme este manual.

**Fluxo de desenvolvimento introduzido na 1.1.0:** execução autônoma via CLI, resposta final em destaque, comandos em detalhes recolhidos, Axon automático e servidores locais que permanecem ativos entre mensagens. Consulte o [guia de desenvolvimento](docs/fluxo-desenvolvimento.md). Os downloads públicos abaixo continuam sendo a versão 1.0.0.

**Downloads:** [Instalador Windows x64](https://github.com/PabloFPereira/octopus/releases/download/v1.0.0/Octopus-Setup-1.0.0-x64.exe) · [Versão portátil](https://github.com/PabloFPereira/octopus/releases/download/v1.0.0/Octopus-Portable-1.0.0-x64.exe) · [Release e hashes de integridade](https://github.com/PabloFPereira/octopus/releases/tag/v1.0.0)

## Instalar no Windows

**Não é necessário instalar Node.js, npm ou Electron para usar o aplicativo.** O instalador inclui o ambiente de execução do Octopus. As ferramentas de IA são opcionais e instaladas separadamente.

1. Baixe `Octopus-Setup-1.0.0-x64.exe` na [Release oficial deste repositório](https://github.com/PabloFPereira/octopus/releases/tag/v1.0.0).
2. Abra o instalador, escolha a pasta e conclua o assistente. A instalação é por usuário.
3. Abra **Octopus** no menu Iniciar ou no atalho da área de trabalho. Não precisa abrir um terminal.
4. Clique em **Adicionar meu primeiro projeto**, selecione uma pasta e crie uma sessão com **Agente simulado** para experimentar sem consumir tokens.

Requisitos: **Windows 10/11 x64**, acesso à pasta escolhida e espaço para o aplicativo. Demonstração e histórico funcionam sem internet; agentes reais exigem conectividade e acesso ao provedor. Esta distribuição foi testada no Windows x64. Não inclui instaladores de macOS, Linux ou Windows ARM.

### Versão portátil

Abra `Octopus-Portable-1.0.0-x64.exe` para usar sem instalar nem criar atalhos. A extração inicial pode demorar alguns segundos. **Portátil se refere ao executável:** os dados continuam em `%APPDATA%\Octopus`, compartilhados com a versão instalada na mesma conta; não ficam ao lado do EXE.

### Assinatura e integridade

Esta distribuição inicial **não possui assinatura digital de editor**. O Windows ou as políticas da organização podem bloquear executáveis sem assinatura. Não desative proteções do sistema; em ambientes gerenciados, solicite liberação ao responsável.

Compare o hash do download com `SHA256SUMS.txt` publicado pelo distribuidor:

```powershell
Get-FileHash .\Octopus-Setup-1.0.0-x64.exe -Algorithm SHA256
```

O hash verifica integridade e não substitui a assinatura de identidade do editor.

## Conectar Claude Code ou Codex

Cada pessoa usa suas próprias ferramentas e sua própria conta. O Octopus não inclui créditos, assinaturas ou credenciais de IA e não solicita suas senhas.

| Agente | Instalação | Preparação |
| --- | --- | --- |
| Claude Code | [CLI nativa oficial para Windows](https://code.claude.com/docs/en/setup#install-claude-code) | Execute `claude --version` e depois `claude` para autenticar |
| Codex | [Instalador nativo oficial para Windows](https://github.com/openai/codex#installing-and-running-codex-cli) | Execute `codex --version` e depois `codex` para autenticar |

Depois da autenticação, **feche e reabra o Octopus**. Confira a disponibilidade em **Preferências**, crie uma sessão com o agente desejado e escolha modelo, esforço e permissões no menu da caixa de mensagem.

Os executáveis `claude.exe`/`codex.exe` devem estar no **PATH** ou em `%USERPROFILE%\.local\bin`. A integração chama os executáveis nativos; instalações somente no WSL não são utilizadas. Caso uma instalação pelo npm forneça apenas um wrapper `.cmd`, prefira o instalador nativo ou disponibilize a pasta do binário nativo no PATH. Ter acesso ao chat do provedor pelo navegador não instala sua CLI.

A detecção verifica os recursos exigidos pelo adaptador. **Preferências** mostra a causa de uma incompatibilidade. O aplicativo não altera hooks, MCPs ou configurações globais dos agentes.

### Axon — opcional

O Axon prepara contexto local de código para revisão antes do envio. Não é necessário para instalar ou usar o Octopus.

Use Python 3.12+ no PATH com uma instalação compatível da biblioteca `axon` (validada com `axon-code` 0.1.0). Instale-a pela distribuição confiável usada no seu ambiente; Octopus não inclui nem baixa Python ou Axon. Verifique:

```powershell
python -c "import axon; print(axon.__file__)"
```

Na sessão, abra **Axon**, crie o índice e ative o contexto. A indexação é explícita; os trechos aparecem para revisão antes do envio. [Detalhes da integração](docs/axon-integracao.md).

## Funcionalidades

- Várias sessões no mesmo projeto e até seis execuções de agentes em paralelo.
- Modelo, esforço e política de execução por sessão, com aprovações quando suportadas.
- Abas, sessões renomeáveis, visualização lado a lado e respostas Markdown com cópia de código.
- Notificações que levam à conversa correta e histórico persistente.
- Uso de tokens por projeto/período e limite mensal local. Os dados vêm dos agentes e não substituem o extrato do provedor; medições ausentes/parciais são identificadas.
- **Localhost:** portas, PID, memória, cadastro de comandos, início/parada/reinício de servidores e logs.
- Encerramento de processos externos após confirmação, protegendo serviços do Windows e processos do Octopus. O encerramento é forçado e pode perder trabalho não salvo.

## Dados, atualização e desinstalação

O histórico fica em `%APPDATA%\Octopus\octopus.sqlite`, com arquivos auxiliares do SQLite. Seus projetos permanecem nas pastas originais; cadastrar ou remover um projeto não copia nem apaga seu código.

Para fazer backup, **feche o Octopus** e copie a pasta `%APPDATA%\Octopus` inteira. Não publique esse backup. A cópia pública não contém bancos, conversas, credenciais, índices Axon ou projetos de quem a gerou; a primeira execução em outra conta começa vazia.

Para atualizar, encerre o aplicativo e execute o próximo instalador. Não há atualização automática. Para remover, use **Configurações do Windows → Aplicativos → Octopus → Desinstalar**. O histórico é preservado; excluí-lo é uma ação manual separada.

Prompts e contexto podem ser enviados ao provedor do agente. No modo **Executar direto**, as operações seguem as permissões da sessão; selecione apenas pastas em que você confia.

## Executar pelo código-fonte

Instale **Node.js 24+ com npm**, obtenha esta pasta e execute no PowerShell, dentro dela:

```powershell
npm ci
npm run build
npm start
```

Para desenvolvimento com atualização da interface, use `npm run dev`. O aplicativo Electron é necessário; abrir apenas a URL do Vite no navegador não disponibiliza os serviços locais. A variável `ELECTRON_RUN_AS_NODE` deve estar ausente ao iniciar Electron.

Em rede corporativa cujo certificado esteja no cofre de confiança do Windows, Node 24 pode usá-lo com `$env:NODE_USE_SYSTEM_CA = '1'`. Mantenha a validação TLS habilitada.

## Gerar e compartilhar uma distribuição

No Windows x64, com as dependências instaladas:

```powershell
npm run check
npm run test:e2e
npm run dist:win
npm run test:packaged
npm run share
```

| Saída | Conteúdo |
| --- | --- |
| `release/Octopus-Setup-1.0.0-x64.exe` | Instalador com atalhos e desinstalador |
| `release/Octopus-Portable-1.0.0-x64.exe` | Executável portátil |
| `release/win-unpacked/Octopus.exe` | Aplicativo extraído para verificar o pacote |
| `share/Octopus/` | Cópia limpa do código para criar um repositório público |
| `share/Octopus-Source-1.0.0.zip` | A mesma cópia em ZIP |
| `share/SHA256SUMS.txt` | Hashes dos instaladores e do ZIP |

A geração pode baixar ferramentas oficiais do empacotador e exige internet. Os scripts não publicam nada automaticamente. O pacote inclui Electron, a interface e dependências de execução; não inclui CLIs autenticadas ou projetos pessoais.

Para compartilhar no LinkedIn, publique `share/Octopus` em seu repositório e anexe os executáveis e `SHA256SUMS.txt` a uma Release. Use o link da Release na publicação. Não envie a pasta de trabalho original nem commite executáveis grandes no histórico Git.

## Documentação

- [Guia de uso](docs/guia-de-uso.md)
- [Integração Axon](docs/axon-integracao.md)
- [Geração e verificação de distribuição](docs/distribuicao.md)
- [Componentes de terceiros](THIRD_PARTY_NOTICES.md)

Octopus é independente e não é um produto oficial da OpenAI ou Anthropic. Marcas e ferramentas dos provedores pertencem aos respectivos responsáveis. Publicar o código não concede, por si só, uma licença aberta; uma licença escolhida pelo autor ficará em `LICENSE`.
