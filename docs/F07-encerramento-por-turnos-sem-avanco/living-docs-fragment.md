# Fragmento de documentos vivos: F07

## Diário

**Encerramento por turnos sem avanço (F07)** — zona vermelha (encerramento por abuso, chamadas ao LLM, migration; Regras 1, 3, 4, 5 e 9). Revisão humana obrigatória; o agente não aprova a própria mudança.

O que mudou: a conversa ganha o contador `noProgressTurns` (migration aditiva `20261208000000_abuse_no_progress_turns`, conversas existentes ficam com 0), separado da sequência de mensagens ruins da F02. O serviço passa ao grafo a etapa do início do turno, o contador e o limite (`ABUSE_NO_PROGRESS_TURNS`, padrão 6, lido como `ABUSE_BAD_STREAK`). Depois de `validate`, o grafo ou vai ao Pinecone (sempre primeiro), ou encerra pelo nó novo `abuseClose` (etapa igual à inicial e contador + 1 no limite), ou gera a resposta. O serviço encerra pelo encerramento da F02 com a regra `no_progress`: 1 chamada de chat (a análise), sem a geração, contador gravado com o limite, sequência do turno e sem os dados extraídos. Nos demais turnos, o contador soma 1 sem avanço, zera com avanço e não muda quando a consulta ao Pinecone falha (`pineconeFailed`); o incremento é atômico no banco. O log do encerramento traz `turns=<n>` no lugar de `streak=<n>` e o evento `onAbuseClosed` traz `turns`.

O que foi provado: teste de classe com lote de semente fixa passando pelo serviço e pelo grafo reais (`no-progress.class.spec.ts`), com três controles negativos (contador ignorado, limite deslocado em 1, falha do Pinecone contando); 20 mutantes nos pontos de escrita, de chamada ao LLM, de log e de leitura do limite, todos mortos (por exemplo, `if (!agentState.pineconeFailed)` trocado por `if (true)` reprova `npx jest src/conversations/conversations.service.spec.ts`, e o limite deslocado em 1 reprova o teste de classe); integração com PostgreSQL real (transação, incremento atômico, dois turnos simultâneos); migration aplicada num banco com conversas existentes (coluna inteira, não nula, padrão 0, conversas e mensagem preservadas); e a rota `POST /conversations/:phoneNumber/messages` exercitada ponta a ponta com o `AppModule` real e o PostgreSQL: seis mensagens válidas sem avanço, 6º turno com 1 análise e nenhuma geração, banco com `status=abuse`, `noProgressTurns=6`, 12 mensagens, `console.warn` com `rule=no_progress turns=6` e `409` na mensagem seguinte.

Achado no caminho: o canal do LangGraph devolve `null` (não `undefined`) para entrada ausente; `shouldCloseForNoProgress` testa `typeof noProgressLimit !== "number"` e o teste "nunca encerra sem limite" cobre a regressão.

Pendente do dono (estágio `(owner)` do plano): aplicar a migration `20261208000000_abuse_no_progress_turns` na Neon antes do merge, com `DATABASE_URL_UNPOOLED` e `npx prisma migrate deploy`, e conferir que a coluna existe com as conversas preservadas (D-19; `dados.md`).

Decisão em aberto, responsável o dono: D-18 da spec (o critério de strike por IP no encerramento `no_progress` é da F04; aqui o evento da F02, emitido uma vez com `turns`, é o que a F04 consome).

Ciclos de correção: 0 (nenhum); avaliação final: fail — 22 PASS · 2 FAIL · 0 BLOCKED · 0 MANUAL · 0 SKIPPED (eval-report-2026-12-09T15-16-30Z.md); os 2 FAIL são `living-doc` (DOC-DOCUMENTACAO-01 e DOC-DOCUMENTACAO-02) e passam depois da consolidação do fragmento.

## README

Itens do contrato que só passam depois desta consolidação: DOC-DOCUMENTACAO-01 (`README.md`) e DOC-DOCUMENTACAO-02 (`CHANGELOG.md`). Os dois arquivos são documentos vivos e esta execução não os edita; o patch abaixo é o que os satisfaz, gerado sobre o `README.md` e o `CHANGELOG.md` do commit base desta execução (`git apply` confere). Os números de testes (401 unitários e de integração, 11 deles com PostgreSQL real, e 7 e2e) e de cobertura (96,2% das linhas, 95,3% dos statements, 94,9% dos branches) vêm da verificação final e da cobertura sem `TEST_DATABASE_URL` desta execução; o total anterior do README (339) já estava defasado.

DOC-DOCUMENTACAO-01, arquivo `README.md`, e DOC-DOCUMENTACAO-02, arquivo `CHANGELOG.md`:

```diff
diff --git a/CHANGELOG.md b/CHANGELOG.md
index 3c24b20..b0618cb 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -5,6 +5,9 @@
 ### Added
 - Encerramento da conversa por abuso: a 3ª mensagem ruim seguida na mesma etapa (repetição ou mensagem sem letras nem números) encerra a conversa com o status `abuse`, uma despedida fixa e 0 chamadas ao LLM no turno. O limite é configurável em `ABUSE_BAD_STREAK` (padrão 3).
 - Coluna `badStreak` em `conversations` e valor `abuse` no enum `Status` (migration aditiva `20261204000000_abuse_bad_streak`; aplicar na Neon antes do merge).
+- Encerramento por turnos sem avanço (regra `no_progress`): o 6º turno seguido sem avanço de etapa, qualquer que seja o conteúdo das mensagens, encerra a conversa com o status `abuse` e a despedida fixa. O turno que encerra faz 1 chamada de chat (a análise), sem a geração da resposta, e não grava os dados extraídos nele. Turno que vai ao Pinecone nunca é encerrado por essa regra, e a falha do Pinecone não muda o contador. O limite é configurável em `ABUSE_NO_PROGRESS_TURNS` (padrão 6; entrada em `.env.example`).
+- Coluna `noProgressTurns` em `conversations` (migration aditiva `20261208000000_abuse_no_progress_turns`; aplicar na Neon antes do merge) e nó `abuseClose` no grafo. O log do encerramento `no_progress` traz `turns=<n>` no lugar de `streak=<n>`, e o evento `onAbuseClosed` traz `turns`.
+- Teste de classe do encerramento por turnos sem avanço (`no-progress.class.spec.ts`), com lote gerado por semente fixa e controles negativos, e testes de integração do contador com PostgreSQL real.
 - Log `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo das mensagens. Se o destino do log falhar, o encerramento é mantido e a resposta continua sendo a despedida.
 - Teste de classe do encerramento por abuso, com lote gerado por semente fixa e controles negativos.
 - Testes de integração com PostgreSQL real (`TEST_DATABASE_URL`), rodados na CI com um `postgres:16` descartável.
diff --git a/README.md b/README.md
index 9f2c2b9..324a486 100644
--- a/README.md
+++ b/README.md
@@ -49,7 +49,7 @@ O ponto central foi decidir o que fica com o modelo de linguagem e o que fica co
 - Aceita a data de nascimento no lugar da idade e calcula a idade a partir dela
 - Responde perguntas do lead no meio do funil ("por que você precisa da minha idade?") antes de pedir o dado de novo, sem repetir cumprimentos
 - Qualifica pelo motivo da compra, comparando o significado do texto com uma lista de motivos fortes
-- Encerra a conversa por abuso quando o lead manda 3 mensagens ruins seguidas na mesma etapa (repetição ou mensagem sem letras nem números), com uma despedida fixa e sem chamar o LLM no turno que encerra
+- Encerra a conversa por abuso quando o lead manda 3 mensagens ruins seguidas na mesma etapa (repetição ou mensagem sem letras nem números) ou quando fica 6 turnos seguidos sem avançar de etapa, qualquer que seja o conteúdo das mensagens, com uma despedida fixa. O encerramento por mensagens ruins não chama o LLM, e o por turnos sem avanço faz só 1 chamada de chat (a análise)
 - Sessão expira após 15 minutos sem atividade. Conversas qualificadas, rejeitadas, expiradas ou encerradas por abuso não aceitam novas mensagens
 - Histórico completo de mensagens e variáveis coletadas no PostgreSQL
 
@@ -68,7 +68,7 @@ O ponto central foi decidir o que fica com o modelo de linguagem e o que fica co
 - **Limites de uso sem estado em memória.** Na Vercel, as instâncias não compartilham memória. Os contadores ficam na tabela `usage_counters` do PostgreSQL e são incrementados de forma atômica (`INSERT ... ON CONFLICT ... RETURNING`). Os limites por IP são checados antes do global, para que requisições bloqueadas não consumam a cota de todos, e o IP é gravado como hash SHA-256, não em texto.
 - **Seed do Pinecone idempotente e autocorretivo.** O seed cria o índice se ele não existir (dimensão de `EMBEDDING_DIMENSIONS`, cosseno, serverless), compara os motivos gravados com a lista do código, regrava só se houver diferença e apaga os que sobraram quando a lista encolhe. Um índice existente com dimensão incompatível interrompe o seed com a causa explícita no log.
 - **Sobe com um comando.** Com Docker, o `entrypoint.sh` espera o PostgreSQL, valida as variáveis, aplica as migrations (com retry), popula o Pinecone e inicia a API. Na Vercel, a aplicação sobe mesmo sem as chaves dos provedores: `GET /health` responde e a rota de mensagens devolve `503` explicando o que falta.
-- **Testes e CI/CD.** 339 testes unitários e de integração (6 deles contra um PostgreSQL real) e 7 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e 94% dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push, com um PostgreSQL descartável para os testes de integração. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
+- **Testes e CI/CD.** 401 testes unitários e de integração (11 deles contra um PostgreSQL real) e 7 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e 94% dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push, com um PostgreSQL descartável para os testes de integração. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
 
 ## Stack
 
@@ -104,9 +104,11 @@ flowchart TD
     A --> D[detect<br/>define a etapa a partir do estado]
     D --> V[validate<br/>avança a etapa se o dado chegou]
     V -->|motivo recebido| Q[queryPinecone<br/>similaridade com os motivos fortes]
+    V -->|"etapa igual à inicial e 6º turno sem avanço"| X[abuseClose<br/>encerra sem gerar resposta]
     V -->|demais casos| G[generate<br/>LLM escreve a resposta da etapa]
     Q -->|score calculado| D
     Q -->|falha técnica| F([fim do turno com aviso ao lead])
+    X --> E([fim sem resposta])
     G --> OUT([resposta])
 ```
 
@@ -122,8 +124,9 @@ POST /conversations/:phoneNumber/messages
       → recusa conversa expirada (410) ou encerrada (409: qualified, rejected ou abuse)
       → grava a mensagem do lead e carrega o histórico
       → classifica a mensagem (repetição, sem texto ou válida) e, se ela completa a sequência de mensagens ruins, encerra com status abuse e despedida fixa, sem chamar o agente
-      → LangGraphAgentService.processMessage()           roda o grafo
-      → atualiza variáveis, etapa, status e a sequência  qualified e rejected encerram a conversa
+      → LangGraphAgentService.processMessage()           roda o grafo; no 6º turno seguido sem avanço de etapa ele decide encerrar, depois de 1 chamada (a análise) e sem gerar resposta
+      → se o grafo decidiu encerrar, encerra com status abuse e despedida fixa, sem gravar os dados extraídos no turno
+      → atualiza variáveis, etapa, status, a sequência e o contador de turnos sem avanço  qualified e rejected encerram a conversa
       → grava a resposta do agente
     ← resposta + estado atual da conversa
   ✗ erro do provedor → 503 (sem crédito ou chave) ou 429 (rate limit); outro erro → 500 genérico
@@ -180,10 +183,11 @@ Três casos contam como mensagem ruim, decididos por [message-classifier.ts](src
 
 - **A sequência conta só mensagens ruins seguidas.** Cada mensagem ruim soma 1; uma mensagem válida ou uma etapa do funil que avançou no turno zera. A sequência fica na coluna `badStreak` da conversa, com incremento atômico no banco, porque na Vercel as instâncias não compartilham memória.
 - **A 3ª mensagem ruim seguida encerra a conversa** (`ABUSE_BAD_STREAK`, padrão 3). A decisão é do código e acontece antes do agente: o turno que encerra faz 0 chamadas ao LLM. No caso registrado, são 4 chamadas de chat na fase de abuso em vez de 16.
+- **O 6º turno seguido sem avanço de etapa também encerra a conversa** (`ABUSE_NO_PROGRESS_TURNS`, padrão 6), qualquer que seja o conteúdo das mensagens: "oi", "tudo bem?" e "me conta uma piada" intercalados com mensagens válidas, que a sequência acima zera, não escapam mais. O contador fica na coluna `noProgressTurns`, é separado da sequência e soma 1 em todo turno que termina sem erro e sem avanço de etapa (inclusive quando a análise falha por motivo que não é do provedor); o avanço zera. Quem decide é o grafo, depois da análise e da validação: o turno que encerra faz 1 chamada de chat (a análise), sem a geração da resposta, e o nome, a idade ou o motivo extraídos nesse turno não são gravados. Turno que vai ao Pinecone nunca é encerrado pelo contador, e quando a consulta ao Pinecone falha o contador não soma nem zera.
 - **A despedida é fixa**, sem LLM. Status `abuse`, `finishedAt`, `lastActivity` e a despedida no histórico são gravados numa transação, e a resposta é `200` no formato das demais.
 - **Depois do encerramento**, nova mensagem recebe `409`, sem ser gravada e sem chamar o LLM; a inatividade não altera uma conversa `abuse`.
-- **Turno com erro não mexe na sequência.** Ela só é gravada quando o turno termina sem erro. Falha do banco ao encerrar responde `500` sem chamar o LLM, e a próxima mensagem ruim encerra.
-- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência.
+- **Turno com erro não mexe na sequência nem no contador de turnos sem avanço.** Os dois só são gravados quando o turno termina sem erro. Falha do banco ao encerrar responde `500` sem chamar o LLM, e a próxima mensagem ruim encerra.
+- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência (`turns=<n>` no lugar de `streak=<n>` no encerramento por turnos sem avanço).
 - A regra vale com ou sem `DEMO_MODE`.
 
 ## Como rodar localmente
@@ -292,6 +296,7 @@ Todas estão em [.env.example](.env.example). Com Docker Compose, só `LLM_API_K
 | `DEMO_MODE` | `1` liga os limites de uso da demonstração pública |
 | `RATE_LIMIT_IP_PER_MINUTE` / `RATE_LIMIT_IP_PER_DAY` / `RATE_LIMIT_DAILY_TOTAL` | Limites do modo demonstração. Padrões `6`, `60` e `300` |
 | `ABUSE_BAD_STREAK` | Mensagens ruins seguidas que encerram a conversa por abuso. Padrão `3`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
+| `ABUSE_NO_PROGRESS_TURNS` | Turnos seguidos sem avanço de etapa que encerram a conversa por abuso. Padrão `6`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
 | `FRONTEND_URL` | Origem liberada no CORS. Padrão `http://localhost:3000` |
 | `PORT` | Porta da API. Padrão `8000` |
 
@@ -374,7 +379,7 @@ npm run start:dev
 | `qualified` | Oferece a simulação gratuita | Score ≥ 0,51. A conversa é encerrada |
 | `rejected` | Oferece conteúdo sobre financiamento | Score < 0,51. A conversa é encerrada |
 
-O status da conversa vai de `active` para `qualified`, `rejected`, `expired` ou `abuse` (encerrada por mensagens ruins seguidas, com a etapa em que estava preservada). A expiração é verificada sempre que a conversa é acessada, comparando `lastActivity` com `SESSION_EXPIRY_MINUTES`.
+O status da conversa vai de `active` para `qualified`, `rejected`, `expired` ou `abuse` (encerrada por mensagens ruins seguidas ou por turnos seguidos sem avanço de etapa, com a etapa em que estava preservada). A expiração é verificada sempre que a conversa é acessada, comparando `lastActivity` com `SESSION_EXPIRY_MINUTES`.
 
 **Motivos fortes cadastrados** (em [pinecone-seed.service.ts](src/services/pinecone-seed.service.ts)):
 
@@ -389,7 +394,7 @@ Ao mudar essa lista, o próximo seed regrava o índice sozinho.
 ## Testes
 
 ```bash
-npm test              # 339 testes unitários e de integração (6 pulam sem TEST_DATABASE_URL)
+npm test              # 401 testes unitários e de integração (11 pulam sem TEST_DATABASE_URL)
 npm run test:cov      # mesmos testes, com cobertura mínima de 85%
 npm run test:e2e      # 7 testes e2e da camada HTTP
 npm run lint && npm run format:check
@@ -397,9 +402,9 @@ npm run lint && npm run format:check
 
 Nenhum teste chama a OpenAI, o Gemini ou o Pinecone: os clientes externos são mockados. Os testes cobrem cada nó do grafo, o grafo completo com o RAG aprovando e falhando, a tradução de erros dos provedores, os limites do modo demonstração, o seed do Pinecone (índice desatualizado, lista que encolheu, dimensão incompatível), a validação de ambiente, o `entrypoint.sh` e as migrations. Os testes e2e sobem o módulo NestJS completo com os serviços mockados e verificam validação de entrada (400), conversa encerrada (409) e o formato das respostas.
 
-O encerramento por abuso tem ainda um teste de classe ([abuse-sequence.class.spec.ts](src/conversations/abuse-sequence.class.spec.ts)): um lote de conversas gerado com semente fixa, com entradas hostis (grafias diferentes da mesma mensagem, emoji, dígitos de outros alfabetos, caracteres invisíveis), é comparado a um modelo de referência escrito a partir do PRD, e a mesma bateria precisa reprovar o serviço com a guarda desligada e com o limite deslocado em 1.
+O encerramento por abuso tem ainda um teste de classe ([abuse-sequence.class.spec.ts](src/conversations/abuse-sequence.class.spec.ts)): um lote de conversas gerado com semente fixa, com entradas hostis (grafias diferentes da mesma mensagem, emoji, dígitos de outros alfabetos, caracteres invisíveis), é comparado a um modelo de referência escrito a partir do PRD, e a mesma bateria precisa reprovar o serviço com a guarda desligada e com o limite deslocado em 1. O encerramento por turnos sem avanço tem o seu ([no-progress.class.spec.ts](src/conversations/no-progress.class.spec.ts)): o lote passa pelo serviço e pelo grafo reais, só com o modelo de chat, o RAG e a persistência trocados, e a bateria precisa reprovar o contador ignorado, o limite deslocado em 1 e a falha do Pinecone contando como turno sem avanço.
 
-Os testes de integração com banco ([conversations.db.integration.spec.ts](test/integration/conversations.db.integration.spec.ts)) rodam contra um PostgreSQL real a transação do encerramento, o encerramento único quando duas mensagens simultâneas completam a sequência e o incremento atômico. Eles só rodam com `TEST_DATABASE_URL`; sem ela, são pulados e o motivo aparece na saída. O teste aplica as migrations sozinho, aceita só banco local (`localhost` ou `127.0.0.1`) e apaga apenas as conversas que criou. Para rodá-los localmente:
+Os testes de integração com banco ([conversations.db.integration.spec.ts](test/integration/conversations.db.integration.spec.ts)) rodam contra um PostgreSQL real a transação do encerramento (inclusive o contador de turnos sem avanço gravado no limite), o encerramento único quando duas mensagens ou dois turnos simultâneos completam a sequência ou o contador e o incremento atômico. Eles só rodam com `TEST_DATABASE_URL`; sem ela, são pulados e o motivo aparece na saída. O teste aplica as migrations sozinho, aceita só banco local (`localhost` ou `127.0.0.1`) e apaga apenas as conversas que criou. Para rodá-los localmente:
 
 ```bash
 docker run -d --rm --name talk-to-api-test-pg -e POSTGRES_USER=user -e POSTGRES_PASSWORD=password \
@@ -408,7 +413,7 @@ TEST_DATABASE_URL=postgresql://user:password@localhost:55433/talk_to_api_test np
 docker stop talk-to-api-test-pg
 ```
 
-Cobertura atual (sem `TEST_DATABASE_URL`): 95,7% das linhas, 94,8% dos statements, 94,0% dos branches e 100% das funções.
+Cobertura atual (sem `TEST_DATABASE_URL`): 96,2% das linhas, 95,3% dos statements, 94,9% dos branches e 100% das funções.
 
 O CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) roda lint, Prettier, build, testes unitários e de integração (com um PostgreSQL 16 descartável) e e2e em pushes e pull requests para a `main`. O CD ([.github/workflows/cd.yml](.github/workflows/cd.yml)) gera a imagem Docker e publica no `ghcr.io` a cada push na `main` e a cada tag `v*`.
 
@@ -444,8 +449,9 @@ vercel.json                     # Deploy da API como Vercel Function
 - **Uma conversa encerrada não recomeça.** O telefone é único na tabela de conversas, e depois de `qualified`, `rejected`, `expired` ou `abuse` novas mensagens são recusadas. A interface contorna gerando outro número. O certo seria abrir uma nova conversa para o mesmo número.
 - **A idade é coletada, mas não entra na decisão.** Hoje só o motivo qualifica. O passo natural é calcular o prazo máximo do financiamento a partir da idade e repassar ao especialista.
 - **A qualificação compara com apenas cinco exemplos.** A busca usa o vizinho mais próximo (`topK: 1`). Um motivo legítimo que não se pareça com nenhum dos cinco fica abaixo do limiar. Ampliar a lista ou cadastrar também exemplos de motivos fracos deixaria a classificação mais robusta.
-- **O encerramento por abuso só conta mensagens ruins seguidas na mesma etapa.** Quem alterna mensagens válidas e ruins nunca atinge o limite, e as mensagens ruins não somam entre etapas. A interface de teste mostra "Encerrada por abuso", mas ainda não trava o envio, e o envio seguinte recebe o `409` com "Erro:".
+- **A sequência de mensagens ruins só conta mensagens ruins seguidas na mesma etapa.** As mensagens ruins não somam entre etapas, e uma mensagem válida zera a sequência; quem alterna mensagens válidas e ruins sem avançar é pego pelo contador de turnos sem avanço, no 6º turno seguido. O contador não olha o conteúdo: um lead que fica 6 turnos conversando fora do assunto na mesma etapa é encerrado. A interface de teste mostra "Encerrada por abuso", mas ainda não trava o envio, e o envio seguinte recebe o `409` com "Erro:".
 - **Duas mensagens ruins simultâneas podem passar do limite sem encerrar.** A decisão de encerrar usa a sequência lida no início do turno. Com a sequência em 1 e duas mensagens ruins chegando ao mesmo tempo, as duas vão ao agente e a sequência chega a 3 sem encerrar; a próxima mensagem ruim encerra. Nenhuma mensagem ruim se perde, porque o incremento é atômico, que é o que o PRD exige (`docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/spec.md §Assumptions`).
+- **Dois turnos simultâneos podem deixar o contador de turnos sem avanço no limite sem encerrar.** A decisão de encerrar usa o contador lido no início do turno. Com o contador no limite menos 2 e dois turnos sem avanço ao mesmo tempo, os dois vão ao agente e o contador chega ao limite sem encerrar; o próximo turno sem avanço encerra. Nenhum turno se perde, porque o incremento é atômico (`docs/F07-encerramento-por-turnos-sem-avanco/spec.md §Technical Decisions`, D-14).
 - **Reenviar depois de uma falha do provedor conta como repetição.** A mensagem do lead é gravada antes de o agente rodar. Se o turno falha (`429` ou `503` do provedor, ou `500`), a sequência não muda, mas o reenvio do mesmo texto conta como repetição da mensagem que falhou. Um reenvio sozinho não encerra a conversa.
 - **Os limites de uso são aproximados e não há autenticação.** Os limites só valem com `DEMO_MODE=1`. O global conta mensagens, não chamadas ao provedor (cada mensagem faz duas chamadas de chat e, quando chega o motivo, uma de embeddings). O dia é contado em UTC, enquanto a cota do Gemini zera à meia-noite do Pacífico.
 
```

## CHECKLIST

nada

## Progresso

```json
{"status": "implemented", "failure_reason": "living-doc items wait for the wave's consolidation: DOC-DOCUMENTACAO-01, DOC-DOCUMENTACAO-02", "cycles": 0, "report_path": "docs/F07-encerramento-por-turnos-sem-avanco/eval-report-2026-12-09T15-16-30Z.md", "completed_at": null}
```
