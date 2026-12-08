---
name: integracoes
description: Integrações externas — webhooks, APIs de terceiros, idempotência, limites e falhas.
paths:
  - "src/core/provider-errors.ts"
  - "src/core/llm-config.ts"
  - "src/services/rag.service.ts"
  - "src/agents/graph/nodes/**"
---

## Integrações externas

- **Assinatura de webhook** é conferida sobre o corpo bruto, com comparação em tempo constante (nunca `==`).
- **Toda escrita externa é idempotente** (chave de idempotência ou deduplicação pelo id da origem).
- **Chamada externa tem timeout, número limitado de tentativas e espera crescente.** Falha esgotada é registrada e visível, não engolida.
- **Endpoint público tem limite de taxa.**
- **Corpo de resposta de terceiro nunca entra em mensagem de erro ou log** sem passar por filtro; só tipo de erro, status e campos sabidamente seguros.
- **Falhar fechado:** se uma dependência crítica está ausente ou a identidade é ambígua, recusar com mensagem clara, não seguir com valor padrão.
- **Falha do provedor de IA traduzida como hoje.** Erro do provedor num turno abaixo do limite vira 429 ou 503, e nem a sequência nem o contador de turnos sem avanço são gravados. (fonte: PRD §6 F02, F07)
- **Consulta de bloqueio sem provedor.** O endpoint de consulta de bloqueio não exige as chaves dos provedores, não incrementa contador e não chama o LLM. (fonte: PRD §6 F06)
