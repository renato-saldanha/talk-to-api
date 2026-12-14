---
name: core
description: Visão geral do produto, stack, arquitetura, estrutura e comandos do projeto. Carregado sempre.
---

## Projeto

talk-to-api é um agente de pré-triagem de financiamento imobiliário: conversa com o lead, coleta nome, idade e motivo da compra e decide se ele é qualificado. A demonstração pública roda na Vercel (https://talk-to-api-pi.vercel.app), e cada mensagem gasta crédito da OpenAI pago pelo dono.
Fonte da verdade da iniciativa atual: `docs/prd/protecao-contra-abuso.md` (proteção contra abuso, F01 a F07), com o progresso em `docs/prd/prd_progress.json`. Spec, plano e contrato de cada funcionalidade ficam em `docs/F<ID>-<slug>/`.

## Arquitetura

API NestJS com um grafo LangGraph. Caminho de uma mensagem: `POST /conversations/:phoneNumber/messages` → `MessageProtectionGuard` (chaves e, com `DEMO_MODE=1`, limites de uso) → `ValidationPipe` → `ConversationsController` → `ConversationsService` → grafo (analyze → detect → validate → queryPinecone, abuseClose ou generate) → PostgreSQL. O LLM extrai dados e escreve a resposta; o código decide a etapa do funil e a qualificação (similaridade com os motivos fortes no Pinecone). Detalhe e diagramas: README, seção "Arquitetura".

## Stack

TypeScript, NestJS, Prisma com PostgreSQL (Neon em produção), LangChain/LangGraph, OpenAI (ou Gemini via `OPENAI_BASE_URL`), Pinecone, Jest, ESLint e Prettier. Deploy na Vercel a cada merge. A CI usa Node 20.

## Estrutura

- `src/conversations/` — controller, orquestração do turno, guard de proteção e classificação de mensagens.
- `src/services/` — persistência das conversas, sessão, limites de uso (`usage_counters`), RAG e seed do Pinecone.
- `src/agents/` — grafo do funil (`src/agents/graph/`, nós em `src/agents/graph/nodes/`) e estado (`src/agents/state/`).
- `src/core/` — Prisma, validação de ambiente, configuração do LLM e tradução de erros de provedor.
- `src/health/` e `src/scripts/` — healthcheck, seed do Pinecone e avaliação do limiar.
- `prisma/` — schema e migrations.
- `test/` — testes e2e.
- `frontend/` — interface de teste estática.
- `docs/` — PRD, specs, planos e contratos.

## Comandos

- Instalar: `npm ci` e depois `npx prisma generate`.
- Verificar (os mesmos gates da CI): `npx prisma generate && npm run lint && npm run format:check && npm run build && npm test && npm run test:e2e`. O `npm run lint` roda com `--fix` e pode alterar arquivos.
- Testes: `npm test` (unitários e de integração, cobertura mínima de 85% no `jest.config.js`) e `npm run test:e2e`. Os de integração com PostgreSQL real (`*.integration.spec.ts`) só rodam com `TEST_DATABASE_URL` apontando para um banco local, como na CI; sem ela, pulam com o motivo na saída. Comando para rodá-los localmente: README, seção "Testes".
- Migrations: `npm run prisma:migrate` (`prisma migrate deploy`).
- Rodar local: `npm run start:dev`.

## Fluxo de trabalho

Código novo e bugfix seguem as regras de processo de `regras-inviolaveis.md` (Regras 16, 19). Ao introduzir elemento novo (biblioteca, padrão, convenção ou camada), e antes de finalizar, avalie se uma regra inviolável, uma regra por caminho, o `CLAUDE.md` ou a documentação precisam mudar.
