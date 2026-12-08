---
name: dados
description: Dados e persistência — banco, arquivos de dados, migrações, tratamento e qualidade.
paths:
  - "prisma/**"
  - "src/services/**"
  - "src/core/prisma/**"
---

## Dados e persistência

- **Dado de entrada é tratado antes de ser usado:** tipos, nulos, duplicatas e valores fora do domínio são decididos de forma explícita e documentados; nunca "corrigidos" em silêncio.
- **Dado bruto não se edita.** O tratamento gera uma saída nova e reproduzível por script versionado.
- **Valor vindo do usuário nunca é interpolado em consulta** (SQL ou equivalente); sempre parâmetro. Identificador dinâmico só de lista fechada.
- **Migração aplicada nunca é editada;** mudança é migração nova.
- **Zero, ausência de dado e erro são três coisas distintas,** com três mensagens.
- **A data de referência do dado é sempre rastreável** (de quando é a informação que o usuário recebe).
- **Migration aditiva.** Campo ou valor de enum novo entra por migration aditiva, que aplica num banco com conversas existentes; a migration é aplicada na Neon antes do merge, como manda o passo de deploy do README. (fonte: PRD §6 F02, F07)
- **Strikes e bloqueios em `usage_counters`.** Ficam na tabela de contadores, sem migration nova, chaveados pelo hash do IP. (fonte: PRD §6 F04)
- **Gravação do encerramento de uma vez.** Status `abuse`, etapa inalterada, `finishedAt` e `lastActivity` com o momento atual e a despedida no histórico, numa única gravação. No encerramento em que o contador de turnos sem avanço alcança o limite (regra `no_progress`, ou `gibberish` quando vence a precedência), o contador recebe o valor do limite; no encerramento por `no_progress`, os dados extraídos pela análise no turno não são gravados. (fonte: PRD §6 F02, F03, F07)
