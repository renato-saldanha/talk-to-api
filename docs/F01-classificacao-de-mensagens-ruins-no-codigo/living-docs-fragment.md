# Fragmento de documentos vivos: F01 — Classificação de mensagens ruins no código

## Diário

F01 — Classificação de mensagens ruins no código. Criado o módulo puro `src/conversations/message-classifier.ts`, com `normalizeMessage` e `classifyMessage`, que classifica cada mensagem do lead como `valid`, `repetition` ou `no_text`. `no_text` (nenhuma letra nem número, em qualquer alfabeto) vence a repetição (mensagem igual à anterior do lead depois da normalização: NFC, espaços, minúsculas e pontuação das pontas). Sem banco, sem LLM e sem estado entre chamadas. Nada chama o classificador ainda: a ligação em `processMessage` é da F02. Os testes unitários cobrem 100% de linhas e ramos do módulo, inclusive um processo filho que confirma que nenhum módulo de banco ou de LLM é carregado.

## README

nada

## CHECKLIST

nada

## Progresso

```json
{"status": "implemented", "failure_reason": null}
```
