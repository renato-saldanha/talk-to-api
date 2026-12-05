---
name: limites-criticos
description: Limites operacionais numéricos do produto (tamanhos, prazos, quantidades, latência). Carregado sempre.
---

## Limites críticos

Constante com limite de domínio é nomeada no topo do módulo (nunca `if x > 50:`). Mudou um número aqui, mudou na especificação de origem na mesma entrega.

| Recurso | Limite | Ação / origem |
|---|---|---|
| Mensagens ruins seguidas que encerram a conversa | 3 (`ABUSE_BAD_STREAK`) | encerra com status `abuse`; valor não inteiro ou menor que 1 cai em 3 / PRD §6 F02 |
| Strikes que bloqueiam o IP | 3 em 7 dias (`ABUSE_STRIKES_TO_BLOCK`, `ABUSE_BLOCK_DAYS`) | bloqueio do IP; valores inválidos caem no padrão / PRD §6 F04 |
| Duração do bloqueio | 7 dias (`ABUSE_BLOCK_DAYS`) | contados do strike que completou o limite; ao terminar, os strikes anteriores deixam de contar / PRD §6 F04 |
| Conteúdo da mensagem | 1 a 500 caracteres | validado pela API antes da classificação / PRD §6 F01 |
| Mensagens por IP | 6 por minuto, 60 por dia | 429; valores padrão fora de escopo para mudança / PRD §1, §7 |
| Mensagens por dia, todos os visitantes | 300 | 503 "limite diário atingido" / PRD §2, §7 |
| Chamadas de chat num turno normal | 2 (análise e resposta) | turno com mensagem válida continua com exatamente 2 / PRD §6 F03 |
| Chamadas de chat no turno de encerramento | 0 (decisão do código) ou 1 (análise) | a geração de resposta não é chamada / PRD §6 F02 |
| Consulta de bloqueio ao carregar a página | 5 s de tempo limite | falha ou tempo esgotado conta como não bloqueado / PRD §6 F06 |
