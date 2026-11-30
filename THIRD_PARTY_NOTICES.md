# Componentes de terceiros

Octopus usa Electron (MIT), React/React DOM (MIT), Lucide (ISC), Zod (MIT), react-markdown e remark-gfm (MIT), além de suas dependências transitivas. Os avisos de Chromium e Electron acompanham `LICENSE.electron.txt` e `LICENSES.chromium.html` da distribuição.

O Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) mantém seus próprios direitos e condições, descritos no README e nos arquivos distribuídos pela Anthropic. Consulte os [termos indicados pelo SDK](https://code.claude.com/docs/en/legal-and-compliance). Uma licença do código original do Octopus não relicencia esse SDK nem as ferramentas dos provedores.

As CLIs nativas do Claude Code e do Codex não são incluídas no instalador: cada usuário instala e autentica suas ferramentas separadamente. O Axon e o Python também são opcionais e não são redistribuídos neste pacote.

As versões exatas estão em `package-lock.json`. As licenças das dependências de execução permanecem nos respectivos diretórios `node_modules` dentro de `resources/app.asar`. As ferramentas de compilação não são requisitos para usar o instalador.
