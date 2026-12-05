# Fragmento de documentos vivos: F02

## Diário

Ciclos de correção: 0; avaliação final: fail (apenas itens living-doc) — 33 PASS · 2 FAIL · 0 BLOCKED · 0 MANUAL · 0 SKIPPED (eval-report-2026-12-05T01-14-40Z.md); os 2 FAIL são DOC-DOCUMENTACAO-01 e DOC-DOCUMENTACAO-02, que passam na consolidação deste fragmento

## README

Itens do contrato que só passam depois desta consolidação: DOC-DOCUMENTACAO-01 (`README.md`) e DOC-DOCUMENTACAO-02 (`CHANGELOG.md`). Os dois arquivos são documentos vivos e esta execução não os edita; o patch abaixo é o que os satisfaz, gerado sobre o `README.md` e o `CHANGELOG.md` de `main` (`git apply` confere). Os números de testes (289 unitários e de integração, 7 e2e) e de cobertura (95,65% das linhas, 93,33% dos branches) vêm da verificação final desta execução.

DOC-DOCUMENTACAO-01, arquivo `README.md`, e DOC-DOCUMENTACAO-02, arquivo `CHANGELOG.md`:

```diff
diff --git a/CHANGELOG.md b/CHANGELOG.md
index 25002a3..0d14f4d 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -1,5 +1,15 @@
 # Changelog
 
+## [Unreleased]
+
+### Added
+- Encerramento da conversa por abuso: a 3ª mensagem ruim seguida na mesma etapa (repetição ou mensagem sem letras nem números) encerra a conversa com o status `abuse`, uma despedida fixa e 0 chamadas ao LLM no turno. O limite é configurável em `ABUSE_BAD_STREAK` (padrão 3).
+- Coluna `badStreak` em `conversations` e valor `abuse` no enum `Status` (migration aditiva `20261204000000_abuse_bad_streak`; aplicar na Neon antes do merge).
+- Log `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo das mensagens.
+
+### Changed
+- `POST /conversations/:phoneNumber/messages` responde `200` em todo turno processado (antes `201`). Conversa `abuse` recusa novas mensagens com `409`.
+
 ## [1.1.0] - 2026-11-27
 
 ### Added
diff --git a/README.md b/README.md
index 5640d13..5915aab 100644
--- a/README.md
+++ b/README.md
@@ -49,7 +49,8 @@ O ponto central foi decidir o que fica com o modelo de linguagem e o que fica co
 - Aceita a data de nascimento no lugar da idade e calcula a idade a partir dela
 - Responde perguntas do lead no meio do funil ("por que você precisa da minha idade?") antes de pedir o dado de novo, sem repetir cumprimentos
 - Qualifica pelo motivo da compra, comparando o significado do texto com uma lista de motivos fortes
-- Sessão expira após 15 minutos sem atividade. Conversas qualificadas, rejeitadas ou expiradas não aceitam novas mensagens
+- Encerra a conversa por abuso quando o lead manda 3 mensagens ruins seguidas na mesma etapa (repetição ou mensagem sem letras nem números), com uma despedida fixa e sem chamar o LLM no turno que encerra
+- Sessão expira após 15 minutos sem atividade. Conversas qualificadas, rejeitadas, expiradas ou encerradas por abuso não aceitam novas mensagens
 - Histórico completo de mensagens e variáveis coletadas no PostgreSQL
 
 **API e operação**
@@ -67,7 +68,7 @@ O ponto central foi decidir o que fica com o modelo de linguagem e o que fica co
 - **Limites de uso sem estado em memória.** Na Vercel, as instâncias não compartilham memória. Os contadores ficam na tabela `usage_counters` do PostgreSQL e são incrementados de forma atômica (`INSERT ... ON CONFLICT ... RETURNING`). Os limites por IP são checados antes do global, para que requisições bloqueadas não consumam a cota de todos, e o IP é gravado como hash SHA-256, não em texto.
 - **Seed do Pinecone idempotente e autocorretivo.** O seed cria o índice se ele não existir (dimensão de `EMBEDDING_DIMENSIONS`, cosseno, serverless), compara os motivos gravados com a lista do código, regrava só se houver diferença e apaga os que sobraram quando a lista encolhe. Um índice existente com dimensão incompatível interrompe o seed com a causa explícita no log.
 - **Sobe com um comando.** Com Docker, o `entrypoint.sh` espera o PostgreSQL, valida as variáveis, aplica as migrations (com retry), popula o Pinecone e inicia a API. Na Vercel, a aplicação sobe mesmo sem as chaves dos provedores: `GET /health` responde e a rota de mensagens devolve `503` explicando o que falta.
-- **Testes e CI/CD.** 193 testes unitários e de integração e 6 testes e2e (Jest + Supertest), com cobertura de 95% das linhas e 91% dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
+- **Testes e CI/CD.** 289 testes unitários e de integração e 7 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e 93% dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
 
 ## Stack
 
@@ -118,10 +119,11 @@ POST /conversations/:phoneNumber/messages
   → ConversationsController
     → ConversationsService.processMessage()
       → ConversationService.findOrCreateConversation()   cria a conversa ou marca como expirada
-      → recusa conversa expirada (410) ou encerrada (409)
+      → recusa conversa expirada (410) ou encerrada (409: qualified, rejected ou abuse)
       → grava a mensagem do lead e carrega o histórico
+      → classifica a mensagem (repetição, sem texto ou válida) e, se ela completa a sequência de mensagens ruins, encerra com status abuse e despedida fixa, sem chamar o agente
       → LangGraphAgentService.processMessage()           roda o grafo
-      → atualiza variáveis, etapa e status               qualified e rejected encerram a conversa
+      → atualiza variáveis, etapa, status e a sequência  qualified e rejected encerram a conversa
       → grava a resposta do agente
     ← resposta + estado atual da conversa
   ✗ erro do provedor → 429 (cota) ou 503 (chave)
@@ -170,6 +172,20 @@ ENV_FILE=.env.gemini.local npm run eval:threshold   # outro provedor, em outro a
 
 O script calcula a similaridade de cosseno com o motivo forte mais próximo, a mesma conta que o Pinecone faz, então precisa só da chave do provedor de embeddings.
 
+### Proteção contra abuso
+
+Cada mensagem custa duas chamadas de chat com o histórico inteiro, e o limite por minuto não pega quem repete devagar. No caso registrado, uma única conversa gastou 16 chamadas repetindo "35". A regra por etapa, e não por minuto, deixa o ritmo de fora.
+
+Três casos contam como mensagem ruim, decididos por [message-classifier.ts](src/conversations/message-classifier.ts) sem banco nem LLM: repetição da mensagem anterior do lead, mensagem sem letras nem números (só emoji ou símbolos) e texto sem sentido (este último ainda não é detectado). Mensagem fora do assunto, ofensa ou pergunta parecida mas não idêntica não conta. A mensagem anterior de referência é a última do lead que tem letra ou número, então "35", "😀", "35" encerra do mesmo jeito que três "35".
+
+- **A sequência conta só mensagens ruins seguidas.** Cada mensagem ruim soma 1; uma mensagem válida ou uma etapa do funil que avançou no turno zera. A sequência fica na coluna `badStreak` da conversa, com incremento atômico no banco, porque na Vercel as instâncias não compartilham memória.
+- **A 3ª mensagem ruim seguida encerra a conversa** (`ABUSE_BAD_STREAK`, padrão 3). A decisão é do código e acontece antes do agente: o turno que encerra faz 0 chamadas ao LLM. No caso registrado, são 4 chamadas de chat na fase de abuso em vez de 16.
+- **A despedida é fixa**, sem LLM. Status `abuse`, `finishedAt`, `lastActivity` e a despedida no histórico são gravados numa transação, e a resposta é `200` no formato das demais.
+- **Depois do encerramento**, nova mensagem recebe `409`, sem ser gravada e sem chamar o LLM; a inatividade não altera uma conversa `abuse`.
+- **Turno com erro não mexe na sequência.** Ela só é gravada quando o turno termina sem erro. Falha do banco ao encerrar responde `500` sem chamar o LLM, e a próxima mensagem ruim encerra.
+- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência.
+- A regra vale com ou sem `DEMO_MODE`.
+
 ## Como rodar localmente
 
 Pré-requisitos: Docker, uma chave da OpenAI (ou do Gemini, gratuita; veja [Usar o Gemini](#usar-o-gemini-plano-gratuito)) e uma chave do Pinecone (o plano gratuito basta).
@@ -201,7 +217,7 @@ Para ver os logs da API: `docker compose logs -f api`. Para voltar o banco ao es
 
 #### `POST /conversations/:phoneNumber/messages`
 
-Processa uma mensagem do lead e devolve a resposta do agente.
+Processa uma mensagem do lead e devolve a resposta do agente. Responde `200` em todo turno processado, inclusive no encerramento por abuso, em que `content` é a despedida fixa e `conversation.status` é `abuse`.
 
 ```json
 // requisição
@@ -223,7 +239,7 @@ Processa uma mensagem do lead e devolve a resposta do agente.
 | Código | Quando |
 |---|---|
 | `400` | Body inválido ou mensagem com mais de 500 caracteres |
-| `409` | Conversa já encerrada (`qualified` ou `rejected`) |
+| `409` | Conversa já encerrada (`qualified`, `rejected` ou `abuse`) |
 | `410` | Conversa expirada por inatividade |
 | `429` | Cota do provedor de IA esgotada ou, com `DEMO_MODE=1`, limite por IP atingido |
 | `503` | Chave de um provedor ausente ou inválida ou, com `DEMO_MODE=1`, limite diário global atingido |
@@ -274,6 +290,7 @@ Todas estão em [.env.example](.env.example). Com Docker Compose, só `LLM_API_K
 | `SEED_PINECONE_ON_BUILD` | `1` roda o seed durante o build na Vercel |
 | `DEMO_MODE` | `1` liga os limites de uso da demonstração pública |
 | `RATE_LIMIT_IP_PER_MINUTE` / `RATE_LIMIT_IP_PER_DAY` / `RATE_LIMIT_DAILY_TOTAL` | Limites do modo demonstração. Padrões `6`, `60` e `300` |
+| `ABUSE_BAD_STREAK` | Mensagens ruins seguidas que encerram a conversa por abuso. Padrão `3`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
 | `FRONTEND_URL` | Origem liberada no CORS. Padrão `http://localhost:3000` |
 | `PORT` | Porta da API. Padrão `8000` |
 
@@ -356,7 +373,7 @@ npm run start:dev
 | `qualified` | Oferece a simulação gratuita | Score ≥ 0,51. A conversa é encerrada |
 | `rejected` | Oferece conteúdo sobre financiamento | Score < 0,51. A conversa é encerrada |
 
-O status da conversa vai de `active` para `qualified`, `rejected` ou `expired`. A expiração é verificada sempre que a conversa é acessada, comparando `lastActivity` com `SESSION_EXPIRY_MINUTES`.
+O status da conversa vai de `active` para `qualified`, `rejected`, `expired` ou `abuse` (encerrada por mensagens ruins seguidas, com a etapa em que estava preservada). A expiração é verificada sempre que a conversa é acessada, comparando `lastActivity` com `SESSION_EXPIRY_MINUTES`.
 
 **Motivos fortes cadastrados** (em [pinecone-seed.service.ts](src/services/pinecone-seed.service.ts)):
 
@@ -371,9 +388,9 @@ Ao mudar essa lista, o próximo seed regrava o índice sozinho.
 ## Testes
 
 ```bash
-npm test              # 193 testes unitários e de integração
+npm test              # 289 testes unitários e de integração
 npm run test:cov      # mesmos testes, com cobertura mínima de 85%
-npm run test:e2e      # 6 testes e2e da camada HTTP
+npm run test:e2e      # 7 testes e2e da camada HTTP
 npm run lint && npm run format:check
 ```
 
@@ -412,9 +429,10 @@ vercel.json                     # Deploy da API como Vercel Function
 ## Limitações conhecidas e próximos passos
 
 - **Ainda não há integração real com o WhatsApp.** A API recebe cada mensagem por REST, identificada pelo telefone, e a interface de teste faz o papel do WhatsApp. O próximo passo é um webhook da WhatsApp Cloud API chamando o mesmo serviço.
-- **Uma conversa encerrada não recomeça.** O telefone é único na tabela de conversas, e depois de `qualified`, `rejected` ou `expired` novas mensagens são recusadas. A interface contorna gerando outro número. O certo seria abrir uma nova conversa para o mesmo número.
+- **Uma conversa encerrada não recomeça.** O telefone é único na tabela de conversas, e depois de `qualified`, `rejected`, `expired` ou `abuse` novas mensagens são recusadas. A interface contorna gerando outro número. O certo seria abrir uma nova conversa para o mesmo número.
 - **A idade é coletada, mas não entra na decisão.** Hoje só o motivo qualifica. O passo natural é calcular o prazo máximo do financiamento a partir da idade e repassar ao especialista.
 - **A qualificação compara com apenas cinco exemplos.** A busca usa o vizinho mais próximo (`topK: 1`). Um motivo legítimo que não se pareça com nenhum dos cinco fica abaixo do limiar. Ampliar a lista ou cadastrar também exemplos de motivos fracos deixaria a classificação mais robusta.
+- **O encerramento por abuso só conta mensagens ruins seguidas na mesma etapa.** Quem alterna mensagens válidas e ruins nunca atinge o limite, e as mensagens ruins não somam entre etapas. A interface de teste ainda mostra o status `abuse` como ele chega, e o envio seguinte recebe o `409` com "Erro:".
 - **Os limites de uso são aproximados e não há autenticação.** Os limites só valem com `DEMO_MODE=1`. O global conta mensagens, não chamadas ao provedor (cada mensagem faz duas chamadas de chat e, quando chega o motivo, uma de embeddings). O dia é contado em UTC, enquanto a cota do Gemini zera à meia-noite do Pacífico.
 
 ## Documentação
```

## CHECKLIST

nada

## Progresso

```json
{"status": "implemented", "failure_reason": "living-doc items wait for the wave's consolidation: DOC-DOCUMENTACAO-01, DOC-DOCUMENTACAO-02", "cycles": 0, "report_path": "docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/eval-report-2026-12-05T01-14-40Z.md", "completed_at": null}
```
