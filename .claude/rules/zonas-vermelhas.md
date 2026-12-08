---
name: zonas-vermelhas
description: Áreas em que um erro vira vazamento, número errado ou perda de dado e que exigem revisão humana. Carregado sempre.
---

## Zonas vermelhas (revisão humana obrigatória)

Mexer em qualquer item abaixo exige: (1) dizer **antes** que é zona vermelha e qual regra de `regras-inviolaveis.md` está em jogo; (2) a menor mudança possível; (3) teste que cobre a classe que a regra alcança, não um exemplo só: cada caso da definição escrita na spec ou na regra, entrada hostil gerada com semente fixa e, quando a guarda escreve num destino (log, resposta, arquivo), a falha desse destino; o teste reprova a versão sem a guarda, e achado de revisão nessa área ganha teste na classe, não na instância; (4) a entrega marcada "zona vermelha", com o que foi provado e o comando que mostra o teste reprovando sem a guarda. O agente **nunca aprova a própria mudança** nessas áreas, e uma suíte verde não substitui a revisão.

| Zona | Onde fica | Risco |
|---|---|---|
| Guard de proteção e bloqueio por IP | `src/conversations/message-protection.guard.ts`, `src/services/usage-limit.service.ts` | ordem errada deixa IP bloqueado gastar a cota de todos ou chamar o LLM pago (Regra 11) |
| Hash do IP em contadores e logs | `src/services/usage-limit.service.ts`, guard | IP em texto gravado ou logado expõe dado pessoal (Regra 10) |
| Sequência, turnos sem avanço e encerramento por abuso | `src/conversations/`, `src/services/conversation.service.ts`, grafo em `src/agents/graph/` | encerrar quem testa de verdade derruba a demo para o visitante legítimo; não encerrar deixa o abuso gastar crédito (Regras 1, 3, 4, 5, 9) |
| Chamadas ao LLM | `src/agents/` | chamada a mais gasta o crédito pré-pago do dono; crédito esgotado põe a demo inteira em 429 (PRD §2) |
| Email de contato | variável `CONTACT_EMAIL` (Vercel, `.env`) | email no repositório público (Regra 14) |
| Migrations | `prisma/migrations/` | migration aplicada na Neon não se desfaz; precisa ser aditiva e preservar as conversas existentes (PRD §6 F02, F07) |
