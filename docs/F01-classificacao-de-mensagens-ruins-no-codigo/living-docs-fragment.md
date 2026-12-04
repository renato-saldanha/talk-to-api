# Fragmento de documentos vivos: F01 — Classificação de mensagens ruins no código

## Diário

F01 — Classificação de mensagens ruins no código. Criado o módulo puro `src/conversations/message-classifier.ts`, com `normalizeMessage` e `classifyMessage`, que classifica cada mensagem do lead como `valid`, `repetition` ou `no_text`. `no_text` (nenhuma letra nem número, em qualquer alfabeto) vence a repetição (mensagem igual à anterior do lead depois da normalização: NFC, espaços, minúsculas e pontuação das pontas). Sem banco, sem LLM e sem estado entre chamadas. Nada chama o classificador ainda: a ligação em `processMessage` é da F02. Os testes unitários cobrem 100% de linhas e ramos do módulo, inclusive um processo filho que confirma que nenhum módulo de banco ou de LLM é carregado.

Ciclos de correção: 0; avaliação final: clean — 29 PASS · 0 FAIL · 0 BLOCKED · 0 MANUAL · 0 SKIPPED (eval-report-2026-12-04T20-23-56Z.md)

## README

nada

## CHECKLIST

nada

## Progresso

```json
{"status": "done", "failure_reason": null, "cycles": 0, "report_path": "docs/F01-classificacao-de-mensagens-ruins-no-codigo/eval-report-2026-12-04T20-23-56Z.md", "completed_at": "2026-12-04T20:26:30Z"}
```
