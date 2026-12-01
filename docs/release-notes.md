# Octopus 1.2.0 — Notas da versão

Esta versão do código-fonte reúne as melhorias de desenvolvimento da 1.1 e o isolamento de sessões da 1.2. Os instaladores de uma Release anterior continuam correspondendo à versão indicada em seus nomes. Consulte os [downloads publicados](https://github.com/PabloFPereira/octopus/releases) ou compile este código conforme o README.

## Desenvolvimento por CLI

- Claude Code com ferramentas nativas para editar, executar comandos, testar e criar builds; Codex pelo app-server com política explícita de execução.
- Novas sessões reais usam **Executar direto**; sessões antigas conservam modelo, esforço e permissão. Perfis **Rápido · Haiku**, **Equilibrado · Sonnet** e **Profundo · Opus** no chat.
- Resultado final em destaque e comandos, arquivos, estados e saídas em **Ações executadas**, recolhidas por padrão. Comentários intermediários e blocos de raciocínio não entram na resposta do chat.
- Menos consultas repetidas de modelos e transferência de histórico ao iniciar tarefas Codex.
- Axon com envio automático, revisão manual opcional e buscas durante a tarefa.
- Ferramenta de servidor persistente pelo painel **Localhost**, independente do processo do agente.

## Agentes em paralelo e integração

- Branch e worktree próprios para cada sessão Git, mantendo a pasta original intacta durante o desenvolvimento.
- Proteção de pastas sem Git: uma execução por vez em diretórios iguais ou sobrepostos.
- Fila compartilhada por repositório, inclusive entre projetos em subpastas de um monorepo.
- Combinação com o destino atual em um candidato separado, comandos de validação configuráveis, diff e saída para revisão.
- Aplicação somente após os testes e a revisão; avanços no destino invalidam a aprovação anterior e exigem reconstrução e novos testes.
- Resolução explícita de conflitos, preservação de mudanças locais, cancelamento e recuperação da fila após reinício.
- Novas tabelas locais de atividade, ambientes e integrações, com migrações que preservam projetos, sessões e mensagens.

O isolamento requer Git, commit inicial e checkout original limpo. Dependências, ambientes virtuais e arquivos ignorados não são compartilhados. Conflitos de intenção continuam exigindo revisão humana. Worktrees não são uma sandbox do sistema operacional.

## Verificação

As alterações foram verificadas com testes de domínio, processos, Git e interface, além de um fluxo real do Claude Haiku com Axon, edição, comando de teste, servidor persistente e integração. O pacote Windows foi validado em primeira execução e com dados existentes.

Não inclui atualização automática nem assinatura digital de editor. Claude Code, Codex e Axon são instalados separadamente e usam a configuração de cada usuário. Instalação, permissões e cobrança estão documentadas no README.
