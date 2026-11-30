# Distribuição do Octopus para Windows

`electron-builder.yml` gera um instalador NSIS por usuário e um executável portátil, ambos x64. O identificador `com.octopus.desktop` e o diretório de dados `%APPDATA%\Octopus` são estáveis. O desinstalador preserva o histórico.

`npm run dist:win` gera os ícones a partir de `assets/octopus-mark.svg`, compila o aplicativo e empacota saídas, migrações e dependências de execução. A ponte Python e o simulador ficam em `resources/runtime`, fora do ASAR, pois são abertos por processos externos. Nenhum caminho depende da pasta original de desenvolvimento.

`npm run test:packaged` executa `release/win-unpacked/Octopus.exe` com dados temporários e valida primeira execução vazia, marca, cadastro, streaming em processo filho, persistência e inventário local. Não usa conversas ou projetos pessoais e não faz chamadas de IA.

`npm run share` cria `share/Octopus` por lista explícita de arquivos permitidos e gera um ZIP de código-fonte. Recusa sobrescrever uma cópia existente: preserve uma cópia que recebeu edições e mova-a antes de gerar outra. Relatórios privados de mapeamento, ambientes locais, logs, chaves, bancos, índices e capturas de testes não entram. Um manifesto registra o SHA-256 dos arquivos, e `SHA256SUMS.txt` identifica os artefatos publicáveis. Os binários continuam em `release`, fora do repositório de código.

Antes de publicar outra versão, atualize `package.json` e `package-lock.json`, execute as verificações e gere os artefatos novamente. Atualização automática não está configurada; o usuário executa o próximo instalador.

Esta primeira geração não inclui certificado Authenticode nem afirma editor verificado. O distribuidor pode configurar assinatura no electron-builder com seu próprio certificado. Não desabilite proteções do Windows para distribuir ou instalar.

Referências: [NSIS](https://www.electron.build/nsis/), [configuração do electron-builder](https://www.electron.build/configuration/) e [limitações do ASAR no Electron](https://www.electronjs.org/docs/latest/tutorial/asar-archives).
