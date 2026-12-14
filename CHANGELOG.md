# Changelog

## [Unreleased]

### Added
- Strikes por IP e bloqueio de 7 dias (só com `DEMO_MODE=1` e IP identificado): cada conversa encerrada por abuso soma 1 strike no hash do IP em `usage_counters` (sem migration), e o 3º strike em 7 dias bloqueia o IP por 7 dias. A resposta do encerramento que bloqueou traz `ipBlocked: true` e `blockMessage`; os envios seguintes do IP recebem `403` com a mesma mensagem, antes de qualquer contador e sem chamar o LLM. A limpeza diária preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias.
- Variáveis `ABUSE_STRIKES_TO_BLOCK` (padrão 3), `ABUSE_BLOCK_DAYS` (padrão 7) e `CONTACT_EMAIL` (email de contato na mensagem de bloqueio; sem padrão, fora do repositório). Cadastre `CONTACT_EMAIL` na Vercel antes do merge.
- Encerramento da conversa por abuso: a 3ª mensagem ruim seguida na mesma etapa (repetição ou mensagem sem letras nem números) encerra a conversa com o status `abuse`, uma despedida fixa e 0 chamadas ao LLM no turno. O limite é configurável em `ABUSE_BAD_STREAK` (padrão 3).
- Coluna `badStreak` em `conversations` e valor `abuse` no enum `Status` (migration aditiva `20261204000000_abuse_bad_streak`; aplicar na Neon antes do merge).
- Encerramento por turnos sem avanço (regra `no_progress`): o 6º turno seguido sem avanço de etapa, qualquer que seja o conteúdo das mensagens, encerra a conversa com o status `abuse` e a despedida fixa. O turno que encerra faz 1 chamada de chat (a análise), sem a geração da resposta, e não grava os dados extraídos nele. Turno que vai ao Pinecone nunca é encerrado por essa regra, e a falha do Pinecone não muda o contador. O limite é configurável em `ABUSE_NO_PROGRESS_TURNS` (padrão 6; entrada em `.env.example`).
- Coluna `noProgressTurns` em `conversations` (migration aditiva `20261208000000_abuse_no_progress_turns`; aplicar na Neon antes do merge) e nó `abuseClose` no grafo. O log do encerramento `no_progress` traz `turns=<n>` no lugar de `streak=<n>`, e o evento `onAbuseClosed` traz `turns`.
- Teste de classe do encerramento por turnos sem avanço (`no-progress.class.spec.ts`), com lote gerado por semente fixa e controles negativos, e testes de integração do contador com PostgreSQL real.
- Log `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo das mensagens. Se o destino do log falhar, o encerramento é mantido e a resposta continua sendo a despedida.
- Teste de classe do encerramento por abuso, com lote gerado por semente fixa e controles negativos.
- Testes de integração com PostgreSQL real (`TEST_DATABASE_URL`), rodados na CI com um `postgres:16` descartável.
- Interface de teste mostra o status `abuse` como "Encerrada por abuso".

### Fixed
- CI intermitente: o teste das migrations rodava `prisma generate` no meio da suíte, e o comando apaga e recria `node_modules/.prisma/client`; outra suíte que carregasse o cliente nesse instante falhava com `ENOENT` em `default.js` (CI da `main` em 05/12). O teste agora roda `prisma validate`, que só lê o schema, e um teste novo reprova qualquer suíte que volte a chamar `prisma generate`.
- README: o comando `docker run` dos testes de integração tinha um `\n` literal no lugar da continuação de linha.
- `npm test` e `npm run test:e2e` na raiz não rodam mais as suítes dos worktrees em `.claude/worktrees/`, que são cópias do projeto: o jest ignora `<rootDir>/.claude/`.
- Provedor de IA sem crédito ou com limite de gasto atingido responde `503` "Demonstração temporariamente indisponível: o provedor de IA está sem crédito". Antes, os nós do grafo engoliam o `InsufficientQuotaError` do LangChain, que chega sem status, e o lead recebia um `200` genérico, ou um `500` com o texto da OpenAI quando o erro chegava ao controller. Os demais códigos de cobrança da OpenAI (`credit_balance_exhausted` e os limites de gasto da organização, do projeto e da chave), que chegam como `429`, também viram `503`, em vez do aviso de cota.
- Um erro não traduzido no turno responde `500` com uma mensagem genérica, sem devolver ao cliente o texto do erro.
- Os logs de falha do turno (controller e nós do grafo) registram só a classe, o status, o código e o tipo do erro, sem a mensagem nem o corpo da resposta do provedor. O controller passa a registrar também as falhas traduzidas em `429` e `503`, que antes não iam para o log.
- O log de falhas descarta um código ou tipo com prefixo de chave (`sk-`, `pcsk_`, `AIza`, `gsk_`) também quando ele vem depois de um separador (`Bearer:sk-…`, `invalid_key_sk-…`) ou com maiúsculas trocadas. Antes, só o prefixo no começo do valor, na caixa exata, era descartado.

### Changed
- `POST /conversations/:phoneNumber/messages` responde `200` em todo turno processado (antes `201`). Conversa `abuse` recusa novas mensagens com `409`.
- O `429` de rate limit do provedor de IA diz "O provedor de IA está recebendo muitas requisições agora", em vez de "a cota gratuita foi atingida".

## [1.1.0] - 2026-11-27

### Added
- Provedor de LLM e embeddings configurável por `OPENAI_BASE_URL` (alias `LLM_BASE_URL`) e `EMBEDDING_DIMENSIONS`; uso do Gemini (plano gratuito) documentado no README.
- `OPENAI_TEMPERATURE`: temperatura do chat para todos os nós. Modelos de raciocínio, como `gpt-6-luna`, só aceitam `1`.
- Deploy na Vercel (demonstração pública): `vercel.json`, script `vercel-build`, frontend estático servido pela aplicação, `npm run seed:pinecone` e seed no build com `SEED_PINECONE_ON_BUILD=1`.
- Proteção da rota de mensagens: limite de 500 caracteres, limites por IP e diário global (`DEMO_MODE=1`, tabela `usage_counters`), respostas `429`/`503` em português para cota excedida ou chave ausente.
- Frontend: faixa "Modo demonstração", número de telefone fictício por visitante e botão "Nova conversa".
- `npm run eval:threshold`: mede, num gabarito de 18 motivos fortes e fracos, o score de cada caso contra os motivos fortes e sugere o limiar de qualificação para o modelo de embedding configurado.

### Changed
- O funil passa a qualificar leads de financiamento imobiliário (antes, clínica de emagrecimento): novos motivos fortes, prompts e coluna `purchaseReason`. A migration só renomeia, preservando os dados.
- A pré-triagem pergunta a idade em vez da data de nascimento (coluna `age`). Uma data de nascimento ainda é aceita e convertida em idade; a coluna `birthDate` foi mantida.
- Limiar padrão de qualificação passa de 0,75 para 0,51, o meio do intervalo entre motivos fortes e fracos no gabarito do `eval:threshold`. Valor inválido em `RAG_QUALIFIED_SCORE_THRESHOLD` cai no padrão.
- O seed do Pinecone regrava o índice quando a lista de motivos muda e remove os motivos que saíram da lista.
- Frontend gera um número de telefone novo a cada carregamento. No docker-compose, o nginx serve a interface com `Cache-Control: no-cache`.
- Nós do agente usam `ChatOpenAI` (chat completions) em vez do endpoint de completions legado.
- Dimensão do índice Pinecone vem de `EMBEDDING_DIMENSIONS` (padrão 1536); o seed valida a dimensão de índices existentes.
- Clientes Pinecone e de embeddings são criados sob demanda, e na Vercel a aplicação sobe sem as chaves dos provedores.
- Erros de chave/cota dos provedores deixam de ser engolidos (antes viravam resposta genérica ou lead rejeitado).

### Fixed
- Falha técnica no RAG não rejeita mais o lead: o motivo fica salvo, o agente pede uma nova mensagem e o grafo encerra o turno em vez de entrar em loop.
- Respostas das etapas de coleta reagem ao que o lead escreveu (perguntas, respostas parciais) e não repetem cumprimentos.
- A extração copia o motivo com as palavras do lead, mesmo vago, sem o modelo julgar se é bom nem reescrever em terceira pessoa.
- A resposta usa a idade calculada pelo sistema em vez de recalcular a partir da data de nascimento no histórico.
- Chave inválida do Gemini responde `503` com mensagem clara. O corpo de erro em lista do Gemini passa a ser lido pelo SDK.
- Mensagem para conversa expirada responde `410` e para conversa encerrada (`qualified`/`rejected`) responde `409`, com mensagem em português. Antes as duas respondiam `500`.

### Documentation
- README reestruturado como portfólio: link da demo, funcionalidades, destaques técnicos, arquitetura em Mermaid, decisões técnicas com gabarito reproduzível e limitações conhecidas.
- Passo a passo de deploy na Vercel com conferência antes de promover (`--skip-domain` + `promote`) e deploy automático.

## [1.0.3] - 2026-01-29

### Added
- Testes de integração do entrypoint agora rodam com `npm test` (Jest inclui `test/**/*.integration.spec.ts`).
- Suite e2e mínima (`test/app.e2e-spec.ts`) e `test/jest-e2e.json`; `npm run test:e2e` funcional.
- Testes e2e: GET /health, POST /conversations/:phoneNumber/messages (validação de body inválido e sucesso), GET /conversations/:phoneNumber/status.
- Teste de health com DB e Pinecone ambos desconectados (`health.service.spec.ts`).
- Validação de `PINECONE_ENVIRONMENT` no entrypoint; variável obrigatória na inicialização.
- Testes em `pinecone-seed.service.spec` para createIndex com cloud/region (GCP vs AWS) conforme `PINECONE_ENVIRONMENT`.

### Fixed
- `ensureIndexExists` no Pinecone seed: cloud/region derivados de `PINECONE_ENVIRONMENT` (gcp* → gcp/us-central1; caso contrário aws/us-east-1), em vez de aws/us-east-1 fixo.
- `test:e2e` quebrado por ausência de `test/jest-e2e.json` e de specs e2e.

### Changed
- Jest: `rootDir` `.`, `testMatch` para `**/*.spec.ts` e `**/*.integration.spec.ts`, cobertura apenas em `src/`.
- Dockerfile: imagens base fixadas em `node:20.2.0-alpine3.18`; Alpine 3.18 conserva `openssl1.1-compat` exigido pelo Prisma.

### Documentation
- README: seção de testes atualizada (unit+integration vs e2e, comandos e onde rodam); Quick Start reforça que só `docker-compose up` após `.env` é necessário.

## [1.0.2] - 2026-01-29

### Added
- Interface web frontend para testar a API (`frontend/`)
  - HTML/CSS/JS simples simulando WhatsApp
  - Campo para configurar número de telefone e URL da API
  - Área de chat com mensagens do usuário e assistente
  - Exibição do status da conversa e informações coletadas
  - Indicadores visuais coloridos (active, qualified, rejected, expired)
- CORS habilitado no NestJS para permitir requisições do frontend
- Serviço frontend no Docker Compose (nginx) servindo em `http://localhost:3000`
- Variável de ambiente `FRONTEND_URL` para configuração do CORS

### Fixed
- Corrigido problema do entrypoint.sh não encontrado no Docker
  - Ajustado Dockerfile para copiar scripts corretamente
  - Adicionada conversão de line endings (CRLF → LF)
  - Mudado ENTRYPOINT para usar `/bin/sh` explicitamente
- Corrigido problema do Prisma Engine no Docker
  - Adicionado openssl1.1-compat e libc6-compat (necessários para Prisma no Alpine)
  - Copiado Prisma CLI e Engine do builder stage para garantir binário correto
  - Regenerado Prisma Client no stage final para garantir engine correto
  - Melhorado tratamento de erros no entrypoint com retry logic para migrations
  - Adicionada verificação de instalação do Prisma antes de executar migrations
- Melhorado entrypoint.sh com verificação de banco de dados
- Adicionados logs mais detalhados no entrypoint
- Removido atributo `version` obsoleto do docker-compose.yml

### Improved
- README atualizado com informações sobre o frontend
- Documentação do frontend em `frontend/README.md`

## [1.0.1] - 2026-01-29

### Added
- Testes completos para `analyze-message.node.ts` (extração de informações, parsing JSON, tratamento de erros)
- Testes completos para `generate-response.node.ts` (geração de resposta, diferentes etapas, tratamento de erros)
- Testes de integração para entrypoint (`test/integration/entrypoint.integration.spec.ts`)
- Testes para validação de migrations (`src/core/prisma/prisma-migrations.spec.ts`)
- Testes adicionais para aumentar cobertura de branches em `detect-step.node.ts` e `validate-response.node.ts`
- Testes de expiração de sessão após 15 minutos
- Testes de atualização de status para qualified e rejected

### Fixed
- Corrigidos caminhos de import nos testes (conversation-state)
- Corrigidos tipos nos mocks dos testes (OpenAI, Pinecone)
- Corrigidos tipos nos testes de conversations.service e conversations.controller
- Corrigidos mocks do PineconeSeedService para funcionar corretamente
- Corrigido teste de expiração de sessão

### Improved
- Cobertura de código aumentada para ≥85%:
  - Statements: 89.03% (≥85% ✅)
  - Branches: 85.54% (≥85% ✅)
  - Functions: 98.43% (≥85% ✅)
  - Lines: 90.37% (≥85% ✅)
- Todos os testes dos entregáveis (3.1-3.11) implementados e passando
- Total de 106 testes passando (0 falhas)

## [1.0.0] - 2026-01-29

### Added
- Setup base do projeto NestJS com TypeScript
- Configuração Docker Compose com PostgreSQL
- Schema Prisma com modelos Conversation e Message
- Health check endpoint (`GET /health`)
- Validação de variáveis de ambiente na inicialização
- Serviço de seed automático do Pinecone com 5 motivos fortes
- Gerenciamento de sessão com expiração de 15 minutos
- Agente LangGraph completo com 5 nós:
  - analyze-message: Analisa mensagem do usuário
  - detect-step: Detecta etapa atual do funil
  - validate-response: Valida resposta e decide avançar/repetir
  - query-pinecone: Consulta RAG para qualificação
  - generate-response: Gera resposta humanizada
- Endpoints REST:
  - `POST /conversations/:phoneNumber/messages` - Processa mensagem
  - `GET /conversations/:phoneNumber/status` - Status da conversa
  - `GET /health` - Health check
- Script de entrypoint automatizado (`entrypoint.sh`)
- Script de espera do PostgreSQL (`wait-for-postgres.sh`)
- Dockerfile multi-stage com usuário não-root
- Testes unitários e de integração com cobertura ≥85%
- README completo com Quick Start e documentação detalhada

### Technical Details
- **Automação Completa**: Todo o setup é executado automaticamente via Docker Compose
- **Idempotência**: Seed do Pinecone pode ser executado múltiplas vezes sem erro
- **Health Checks**: PostgreSQL com health check obrigatório antes da API iniciar
- **Validação de Ambiente**: Variáveis obrigatórias são validadas na inicialização
- **Migrations Automáticas**: Prisma migrations são aplicadas automaticamente no startup
- **Session Management**: Expiração automática após 15 minutos de inatividade
- **RAG Integration**: Qualificação de leads via similaridade de embeddings no Pinecone

### Testing
- Testes unitários para todos os serviços
- Testes de integração para endpoints
- Testes de validação de ambiente
- Testes de gerenciamento de sessão
- Testes de nós do LangGraph
- Cobertura de código ≥85%

### Documentation
- README com Quick Start (3 passos)
- Documentação de endpoints com exemplos
- Estrutura do projeto documentada
- Variáveis de ambiente documentadas
- Instruções de desenvolvimento e testes
