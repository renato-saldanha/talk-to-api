---
name: regras-inviolaveis
description: Regras invioláveis do projeto — domínio e processo de trabalho. Carregado sempre.
---

Cite a regra pelo número em código, comentários e PRs ("Regra 3"). Desvio de uma regra: **PARAR**, reportar o trade-off e esperar aprovação. Justificativa longa e histórico vão para o ADR ou para `docs/`, não para este arquivo.

## Regras do domínio

1. **Só três casos contam como mensagem ruim.** Repetição, mensagem sem letras nem números e texto sem sentido. Mensagem fora do assunto, ofensa ou pergunta parecida mas não idêntica não conta como ruim; conta como turno sem avanço quando a etapa não avança. (fonte: PRD §7)
2. **A classificação de mensagens é função pura.** Recebe a mensagem nova e a anterior do lead, devolve `repetition`, `no_text` ou válida, sem acesso ao banco nem ao LLM. (fonte: PRD §6 F01)
3. **A sequência conta só mensagens ruins seguidas; o contador de turnos sem avanço é outro.** Na sequência, mensagem ruim soma 1 e mensagem válida ou etapa que avançou no turno zera. No contador, todo turno que termina sem erro e sem avanço de etapa soma 1, qualquer que seja a mensagem (inclusive quando a análise falha por motivo que não é do provedor), e o avanço zera; exceções: turno em que a consulta ao Pinecone falha não soma nem zera, o encerramento decidido pelo código não muda o contador, e turno que vai ao Pinecone nunca é encerrado pelo contador. Os dois incrementos são atômicos no banco. (fonte: PRD §6 F02, F07)
4. **Turno com erro não mexe na sequência nem no contador de turnos sem avanço.** Os dois só são gravados quando o turno termina sem erro; com falha do provedor (429 ou 503), nenhum dos dois é gravado. Falha do banco ao gravar o encerramento responde 500 e não chama a geração de resposta; se a decisão foi do código, também não chama o LLM. (fonte: PRD §6 F02, F07)
5. **Encerramento decidido pelo código não chama o LLM.** Se a mensagem ruim completa a sequência, a conversa encerra antes do agente, com 0 chamadas ao LLM no turno. Encerramento que depende da análise (texto sem sentido, turnos sem avanço) faz só a análise: 1 chamada, sem a geração de resposta. Num turno há no máximo um encerramento e um strike; se `gibberish` e `no_progress` valem juntos, a regra gravada é `gibberish`. (fonte: PRD §6 F02, F03, F07)
6. **A despedida do encerramento é fixa, sem LLM.** O texto é o definido no PRD e é gravado no histórico como mensagem do assistente. (fonte: PRD §6 F02)
7. **Uma só mensagem de bloqueio.** O mesmo texto vai na resposta do 3º strike, no 403 e na consulta de bloqueio ao carregar a página. (fonte: PRD §6 F04)
8. **Conversa `abuse` não aceita mensagens.** Nova mensagem recebe 409 sem ser gravada e sem chamar o LLM; a inatividade não altera uma conversa `abuse`. (fonte: PRD §6 F02)
9. **Log de encerramento sem conteúdo.** `console.warn` com id da conversa, etapa, regra e tamanho da sequência (`streak=<n>`; no encerramento por `no_progress`, `turns=<n>`); o conteúdo das mensagens nunca vai para o log. (fonte: PRD §6 F02, F07)
10. **IP só como hash.** O IP é identificado pelo hash SHA-256 de 16 caracteres que o guard usa; o IP em texto nunca é gravado nem vai para o log. (fonte: PRD §6 F04)
11. **Bloqueio checado antes de qualquer contador.** Ordem no guard: chaves dos provedores, `DEMO_MODE`, bloqueio do IP, limite por minuto, por dia e global. IP bloqueado responde 403 sem incrementar contador e sem chegar ao serviço. (fonte: PRD §6 F04)
12. **Strike só no modo demonstração e com IP conhecido.** Sem `DEMO_MODE=1` nenhum strike é registrado; com IP `unknown` também não. (fonte: PRD §6 F04)
13. **A limpeza diária preserva strikes e bloqueios.** `purgeOlderThanDays(2)` não apaga strikes nem bloqueios com menos de `ABUSE_BLOCK_DAYS` dias. (fonte: PRD §6 F04)
14. **Email de contato fora do repositório.** `CONTACT_EMAIL` vem de variável de ambiente, fora do código do repositório público; sem ela, a linha de contato some da mensagem. (fonte: PRD §6 F04)
15. **Aviso de bloqueio sem "Erro:".** O aviso de bloqueio tem estilo próprio e nunca leva o prefixo "Erro:"; os demais erros continuam como hoje. (fonte: PRD §6 F05)

## Processo de trabalho

16. **"Pronto" exige evidência.** Rodar o que prova (`npx prisma generate && npm run lint && npm run format:check && npm run build && npm test && npm run test:e2e`). Para o que o usuário lê ou recebe, exercitar ponta a ponta e citar a saída; suíte verde não substitui. Ferramenta ausente: dizer isso e rodar o que existir; nunca declarar verde sem ter rodado.
17. **Uma tarefa por vez, validada antes da próxima.** Sem validação em lote; lote com mais de 10 itens usa agregado mais amostra de pelo menos 10%.
18. **Falha pré-existente achada na validação entra no escopo** se custar até 30 min ou 20 correções triviais; maior que isso, reportar e perguntar. Achado pequeno de revisão se corrige na mesma entrega. Sinais de fuga: "fora de escopo", "tratar depois".
19. **O escopo é o que foi pedido.** Parar e perguntar antes de iniciativa não pedida: refatorar, renomear, "limpar", criar arquivo "útil", ampliar o pedido por interpretação. Única exceção: typo no trecho exato que já está sendo editado.
20. **TDD para código novo e bugfix.** O teste vermelho vem antes e falha pelo motivo certo (comportamento ausente, não fixture ou import quebrado). Bug achado em revisão ou medição ganha primeiro o teste que o reproduz. Dispensa: typo, refactor mecânico sem mudar comportamento, mudança só de documentação ou configuração.
21. **Toda mudança entra por branch e PR; nunca commit direto na branch padrão.** O agente commita na branch da funcionalidade (mensagem em pt-BR, no imperativo, com escopo; um commit por fase do `plan.md` e um por ciclo de correção, só com a verificação verde, mais um commit final só com os artefatos da execução: diário, eval-report e progresso), faz push da branch e abre a PR. **Só com a confirmação explícita do dono na sessão, a cada ato:** merge de PR na branch padrão, qualquer mudança direto na branch padrão, `--amend`, `reset --hard`, `rebase` e force push; a confirmação de um ato não vale para o próximo. Trazer a branch padrão para a branch da funcionalidade (sincronizar) não precisa de confirmação. Proibidos ao agente: `--no-verify`, `git add -f`, `git add -A`, `git add .` e desligar a assinatura de commits quando ela existir.
22. **Merge exige review de um agente de contexto novo.** Antes do merge, o `revisor-de-pr` revisa a PR com contexto novo (recebe a PR e os comandos, nunca a conversa de quem implementou) e roda o teste do que foi implementado, incluindo o de integração quando o comportamento atravessa componentes. O merge continua sendo do dono.
23. **Documentação muda no mesmo ciclo do código.** Decisão de arquitetura e mudança de comportamento são registradas em `docs/` na mesma entrega; decisão em aberto fica como proposta com responsável, nunca como fato.
24. **Renomeou ou moveu símbolo** (tabela, coluna, identificador de domínio, tipo de evento, campo de contrato, arquivo citado)? `git grep` do nome antigo no código **e** em `docs/` e `.claude/`. Hit fora do diff é achado, não ruído.
25. **Medição com IA:** contexto novo por amostra; controle negativo (um teste que reprove a versão errada); teto de custo explícito em todo script que chama o modelo.
26. **Uma fase só fecha sem dívida.** Achado de revisão ou decisão pendente da fase não vira "TODO da próxima"; exceção só registrada com data e gatilho (por exemplo, dependência externa bloqueante).
27. **Segredo nunca aparece em saída de ferramenta.** Só nome e tamanho (`grep -q "^VAR=.\+$"`, `wc`); nunca `cat`, `sed`, `head` ou `grep` de valor em `.env*`, cofre ou credencial. Vazou: avisar na hora, citando só o **nome**, e recomendar rotação.
28. **Exemplo, teste e prompt usam dado sintético.** Nunca dado pessoal real de cliente ou pessoa em arquivo versionado.
