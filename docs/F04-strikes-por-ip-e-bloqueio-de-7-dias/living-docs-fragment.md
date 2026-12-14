# Fragmento de documentos vivos: F04

## Diário

F04 (strikes por IP e bloqueio de 7 dias), zona vermelha (Regras 10, 11, 12 e 13). Os strikes e os bloqueios ficam em `usage_counters` (`abuse-strike:<hash>:<conversa>` e `abuse-block:<hash>`), sem migration. O ouvinte `onAbuseClosed` da F02 grava o strike do hash do IP da requisição, só com `DEMO_MODE=1` e IP conhecido; o 3º strike dentro de `ABUSE_BLOCK_DAYS` dias grava o bloqueio com o momento do strike e a resposta do encerramento ganha `ipBlocked` e `blockMessage`. O `MessageProtectionGuard` checa o bloqueio logo depois de `DEMO_MODE`, antes de qualquer contador, e responde `403` com a mesma mensagem. A limpeza diária preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias. Prova: teste de classe com 200 IPs hostis de semente fixa e dois controles negativos que reprovam; 20 mutantes, todos mortos; integração contra PostgreSQL 16 real (janela, expiração, limpeza e encerramentos simultâneos). Achado do ambiente: com a sessão do banco fora de UTC, o teste de integração do bloqueio falha, porque o `Date` do parâmetro e o `NOW()` ficam em escalas diferentes; a Neon e a CI usam UTC, como o resto dos contadores já supunha (`usage-limit.service.ts`), e a limitação ficou no README. Etapa 4 do plano (dono): cadastrar `CONTACT_EMAIL` nas variáveis de produção da Vercel antes do merge.

## README

Itens do contrato que só passam depois desta consolidação: DOC-DOCUMENTACAO-01 (`README.md`) e DOC-DOCUMENTACAO-02 (`CHANGELOG.md`). Os dois arquivos são documentos vivos e esta execução não os edita; o patch abaixo é o que os satisfaz, gerado sobre o `README.md` e o `CHANGELOG.md` desta branch (`git apply` confere). Os números de testes (440 unitários e de integração, 13 deles contra PostgreSQL real, e 10 e2e) e de cobertura (96,3% das linhas, 95,5% dos statements, 95,4% dos branches, 100% das funções, sem `TEST_DATABASE_URL`) vêm da verificação final desta execução.

DOC-DOCUMENTACAO-01, arquivo `README.md`, e DOC-DOCUMENTACAO-02, arquivo `CHANGELOG.md`:

```diff
diff --git a/CHANGELOG.md b/CHANGELOG.md
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -3,6 +3,8 @@
 ## [Unreleased]
 
 ### Added
+- Strikes por IP e bloqueio de 7 dias (só com `DEMO_MODE=1` e IP identificado): cada conversa encerrada por abuso soma 1 strike no hash do IP em `usage_counters` (sem migration), e o 3º strike em 7 dias bloqueia o IP por 7 dias. A resposta do encerramento que bloqueou traz `ipBlocked: true` e `blockMessage`; os envios seguintes do IP recebem `403` com a mesma mensagem, antes de qualquer contador e sem chamar o LLM. A limpeza diária preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias.
+- Variáveis `ABUSE_STRIKES_TO_BLOCK` (padrão 3), `ABUSE_BLOCK_DAYS` (padrão 7) e `CONTACT_EMAIL` (email de contato na mensagem de bloqueio; sem padrão, fora do repositório). Cadastre `CONTACT_EMAIL` na Vercel antes do merge.
 - Encerramento da conversa por abuso: a 3ª mensagem ruim seguida na mesma etapa (repetição ou mensagem sem letras nem números) encerra a conversa com o status `abuse`, uma despedida fixa e 0 chamadas ao LLM no turno. O limite é configurável em `ABUSE_BAD_STREAK` (padrão 3).
 - Coluna `badStreak` em `conversations` e valor `abuse` no enum `Status` (migration aditiva `20261204000000_abuse_bad_streak`; aplicar na Neon antes do merge).
 - Log `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo das mensagens. Se o destino do log falhar, o encerramento é mantido e a resposta continua sendo a despedida.
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -55,7 +55,7 @@
 
 **API e operação**
 - Funciona com a OpenAI ou com o Gemini (plano gratuito), trocando só variáveis de ambiente
-- Modo demonstração para deploy público: limite por IP (por minuto e por dia), limite diário global e mensagens de até 500 caracteres
+- Modo demonstração para deploy público: limite por IP (por minuto e por dia), limite diário global, mensagens de até 500 caracteres e bloqueio do IP por 7 dias depois de 3 conversas encerradas por abuso
 - Falta de crédito ou limite de gasto no provedor e chave ausente viram `503`, e o rate limit vira `429`, sempre com mensagem em português, nunca um erro genérico ou um lead rejeitado por engano
 - Endpoint de status com etapa do funil e dados coletados, e health check que testa PostgreSQL e Pinecone
 - Interface web de teste que simula o WhatsApp, mostra status, etapa e variáveis, e abre uma conversa nova com um clique
@@ -65,10 +65,10 @@
 - **Grafo de estados com responsabilidades separadas.** Cinco nós em LangGraph, e só dois chamam o LLM (extração e resposta). As transições do funil são funções puras sobre o estado, e a qualificação é um score numérico de similaridade.
 - **Falha não vira rejeição.** Há dois tipos de falha, tratados de forma diferente. Erro do provedor (falta de crédito, rate limit, chave inválida) sobe até o controller e vira `503` ou `429`. Um erro que não é do provedor vira `500` com uma mensagem genérica, sem o texto do erro, e o log registra só a classe, o status e o código. Qualquer outra falha na análise do motivo deixa `qualified` em aberto, mantém o motivo salvo e pede ao lead uma nova mensagem, e o grafo encerra o turno em vez de entrar em loop. Antes dessas correções, um índice com dimensão errada ou uma cota esgotada reprovavam o lead.
 - **Provedor de LLM trocável sem mudar código.** OpenAI por padrão. O Gemini entra pela API compatível com a OpenAI, configurando `OPENAI_BASE_URL`, os modelos e `EMBEDDING_DIMENSIONS`. Tudo fica centralizado em [llm-config.ts](src/core/llm-config.ts), que também remove as penalidades que o Gemini recusa com `400` e limita as tentativas a uma, para a requisição não travar quando a cota acaba.
-- **Limites de uso sem estado em memória.** Na Vercel, as instâncias não compartilham memória. Os contadores ficam na tabela `usage_counters` do PostgreSQL e são incrementados de forma atômica (`INSERT ... ON CONFLICT ... RETURNING`). Os limites por IP são checados antes do global, para que requisições bloqueadas não consumam a cota de todos, e o IP é gravado como hash SHA-256, não em texto.
+- **Limites de uso sem estado em memória.** Na Vercel, as instâncias não compartilham memória. Os contadores ficam na tabela `usage_counters` do PostgreSQL e são incrementados de forma atômica (`INSERT ... ON CONFLICT ... RETURNING`). O bloqueio do IP é checado antes de qualquer contador e os limites por IP antes do global, para que requisições bloqueadas não consumam a cota de todos, e o IP é gravado como hash SHA-256, não em texto.
 - **Seed do Pinecone idempotente e autocorretivo.** O seed cria o índice se ele não existir (dimensão de `EMBEDDING_DIMENSIONS`, cosseno, serverless), compara os motivos gravados com a lista do código, regrava só se houver diferença e apaga os que sobraram quando a lista encolhe. Um índice existente com dimensão incompatível interrompe o seed com a causa explícita no log.
 - **Sobe com um comando.** Com Docker, o `entrypoint.sh` espera o PostgreSQL, valida as variáveis, aplica as migrations (com retry), popula o Pinecone e inicia a API. Na Vercel, a aplicação sobe mesmo sem as chaves dos provedores: `GET /health` responde e a rota de mensagens devolve `503` explicando o que falta.
-- **Testes e CI/CD.** 339 testes unitários e de integração (6 deles contra um PostgreSQL real) e 7 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e 94% dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push, com um PostgreSQL descartável para os testes de integração. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
+- **Testes e CI/CD.** 440 testes unitários e de integração (13 deles contra um PostgreSQL real) e 10 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push, com um PostgreSQL descartável para os testes de integração. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.
 
 ## Stack
 
@@ -114,7 +114,7 @@
 
 ```
 POST /conversations/:phoneNumber/messages
-  → MessageProtectionGuard                  exige as chaves; com DEMO_MODE=1, aplica os limites de uso
+  → MessageProtectionGuard                  exige as chaves; com DEMO_MODE=1, recusa o IP bloqueado (403) e aplica os limites de uso
   → ValidationPipe                          content obrigatório, até 500 caracteres
   → ConversationsController
     → ConversationsService.processMessage()
@@ -181,10 +181,22 @@
 - **A sequência conta só mensagens ruins seguidas.** Cada mensagem ruim soma 1; uma mensagem válida ou uma etapa do funil que avançou no turno zera. A sequência fica na coluna `badStreak` da conversa, com incremento atômico no banco, porque na Vercel as instâncias não compartilham memória.
 - **A 3ª mensagem ruim seguida encerra a conversa** (`ABUSE_BAD_STREAK`, padrão 3). A decisão é do código e acontece antes do agente: o turno que encerra faz 0 chamadas ao LLM. No caso registrado, são 4 chamadas de chat na fase de abuso em vez de 16.
 - **A despedida é fixa**, sem LLM. Status `abuse`, `finishedAt`, `lastActivity` e a despedida no histórico são gravados numa transação, e a resposta é `200` no formato das demais.
+- **Cada conversa encerrada por abuso soma 1 strike no IP e o 3º em 7 dias bloqueia o IP por 7 dias** (`ABUSE_STRIKES_TO_BLOCK`, padrão 3, e `ABUSE_BLOCK_DAYS`, padrão 7). Recarregar a página gera um telefone novo e zera a regra por conversa, então o strike fica no IP, gravado como hash SHA-256 de 16 caracteres na tabela `usage_counters`, sem migration. O bloqueio dura `ABUSE_BLOCK_DAYS` dias contados do strike que completou o limite; depois dele, os strikes anteriores deixam de contar. A resposta do encerramento que bloqueou traz `ipBlocked: true` e `blockMessage`; nos envios seguintes o guard responde `403` com a mesma mensagem, antes de qualquer contador e sem chegar ao serviço, então o IP bloqueado não gasta a cota por IP nem a global. A limpeza diária preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias. Só vale com `DEMO_MODE=1` e com IP identificado: sem IP (`unknown`), a conversa encerra e nenhum strike é registrado.
+- **Mensagem de bloqueio única.** O mesmo texto vai na resposta do 3º strike e no `403`. Com `CONTACT_EMAIL` definido, ele inclui a linha "Se acha que foi um engano, fale comigo em ..."; sem a variável, a linha some e o resto fica igual. O endereço vem só do ambiente (Vercel), nunca do repositório.
+- **Desbloqueio manual.** Para liberar um IP antes do prazo, calcule o hash e apague os registros dele (o IP em texto nunca é gravado):
+
+  ```bash
+  printf %s '<ip>' | sha256sum | cut -c1-16
+  ```
+
+  ```sql
+  DELETE FROM usage_counters WHERE key = 'abuse-block:<hash>' OR key LIKE 'abuse-strike:<hash>:%';
+  ```
+
 - **Depois do encerramento**, nova mensagem recebe `409`, sem ser gravada e sem chamar o LLM; a inatividade não altera uma conversa `abuse`.
 - **Turno com erro não mexe na sequência.** Ela só é gravada quando o turno termina sem erro. Falha do banco ao encerrar responde `500` sem chamar o LLM, e a próxima mensagem ruim encerra.
-- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência.
-- A regra vale com ou sem `DEMO_MODE`.
+- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência, e outro por strike e por bloqueio, só com o hash do IP, o número de strikes e o id da conversa.
+- O encerramento por conversa vale com ou sem `DEMO_MODE`; os strikes e o bloqueio por IP, só com `DEMO_MODE=1`.
 
 ## Como rodar localmente
 
@@ -239,6 +251,7 @@
 | Código | Quando |
 |---|---|
 | `400` | Body inválido ou mensagem com mais de 500 caracteres |
+| `403` | Com `DEMO_MODE=1`, IP bloqueado por abuso: a mensagem de bloqueio, sem contar nos limites e sem chamar o LLM |
 | `409` | Conversa já encerrada (`qualified`, `rejected` ou `abuse`) |
 | `410` | Conversa expirada por inatividade |
 | `429` | Rate limit do provedor de IA ou, com `DEMO_MODE=1`, limite por IP atingido |
@@ -292,6 +305,8 @@
 | `DEMO_MODE` | `1` liga os limites de uso da demonstração pública |
 | `RATE_LIMIT_IP_PER_MINUTE` / `RATE_LIMIT_IP_PER_DAY` / `RATE_LIMIT_DAILY_TOTAL` | Limites do modo demonstração. Padrões `6`, `60` e `300` |
 | `ABUSE_BAD_STREAK` | Mensagens ruins seguidas que encerram a conversa por abuso. Padrão `3`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
+| `ABUSE_STRIKES_TO_BLOCK` / `ABUSE_BLOCK_DAYS` | Strikes (conversas encerradas por abuso) que bloqueiam o IP e duração do bloqueio, que também é a janela dos strikes. Padrões `3` e `7`; valor não inteiro ou menor que 1 cai no padrão. Só valem com `DEMO_MODE=1` |
+| `CONTACT_EMAIL` | Email de contato na mensagem de bloqueio. Sem padrão: sem a variável, a linha de contato some. Fica só nas variáveis do ambiente, nunca no repositório |
 | `FRONTEND_URL` | Origem liberada no CORS. Padrão `http://localhost:3000` |
 | `PORT` | Porta da API. Padrão `8000` |
 
@@ -389,9 +404,9 @@
 ## Testes
 
 ```bash
-npm test              # 339 testes unitários e de integração (6 pulam sem TEST_DATABASE_URL)
+npm test              # 440 testes unitários e de integração (13 pulam sem TEST_DATABASE_URL)
 npm run test:cov      # mesmos testes, com cobertura mínima de 85%
-npm run test:e2e      # 7 testes e2e da camada HTTP
+npm run test:e2e      # 10 testes e2e da camada HTTP
 npm run lint && npm run format:check
 ```
 
@@ -399,7 +414,9 @@
 
 O encerramento por abuso tem ainda um teste de classe ([abuse-sequence.class.spec.ts](src/conversations/abuse-sequence.class.spec.ts)): um lote de conversas gerado com semente fixa, com entradas hostis (grafias diferentes da mesma mensagem, emoji, dígitos de outros alfabetos, caracteres invisíveis), é comparado a um modelo de referência escrito a partir do PRD, e a mesma bateria precisa reprovar o serviço com a guarda desligada e com o limite deslocado em 1.
 
-Os testes de integração com banco ([conversations.db.integration.spec.ts](test/integration/conversations.db.integration.spec.ts)) rodam contra um PostgreSQL real a transação do encerramento, o encerramento único quando duas mensagens simultâneas completam a sequência e o incremento atômico. Eles só rodam com `TEST_DATABASE_URL`; sem ela, são pulados e o motivo aparece na saída. O teste aplica as migrations sozinho, aceita só banco local (`localhost` ou `127.0.0.1`) e apaga apenas as conversas que criou. Para rodá-los localmente:
+O bloqueio por IP tem o seu teste de classe ([ip-block.class.spec.ts](src/conversations/ip-block.class.spec.ts)): um lote de IPs hostis (IPv4, IPv6, listas em `X-Forwarded-For`, espaços, caracteres invisíveis, textos longos) gerado com semente fixa passa pelo guard e pelo ouvinte do strike, e a bateria confere o hash de 16 caracteres, a ausência do IP em qualquer linha de log e 0 incrementos de contador para IP bloqueado. A mesma bateria precisa reprovar com o bloqueio checado depois dos contadores e com um log que escreve o IP.
+
+Os testes de integração com banco ([conversations.db.integration.spec.ts](test/integration/conversations.db.integration.spec.ts) e [usage-limit.db.integration.spec.ts](test/integration/usage-limit.db.integration.spec.ts)) rodam contra um PostgreSQL real a transação do encerramento, o encerramento único quando duas mensagens simultâneas completam a sequência, o incremento atômico, a janela de strikes, o bloqueio, a limpeza que preserva strikes e bloqueios e os encerramentos simultâneos do mesmo IP. Eles só rodam com `TEST_DATABASE_URL`; sem ela, são pulados e o motivo aparece na saída. O teste aplica as migrations sozinho, aceita só banco local (`localhost` ou `127.0.0.1`) e apaga apenas as conversas que criou. Para rodá-los localmente:
 
 ```bash
 docker run -d --rm --name talk-to-api-test-pg -e POSTGRES_USER=user -e POSTGRES_PASSWORD=password \
@@ -408,7 +425,7 @@
 docker stop talk-to-api-test-pg
 ```
 
-Cobertura atual (sem `TEST_DATABASE_URL`): 95,7% das linhas, 94,8% dos statements, 94,0% dos branches e 100% das funções.
+Cobertura atual (sem `TEST_DATABASE_URL`): 96,3% das linhas, 95,5% dos statements, 95,4% dos branches e 100% das funções.
 
 O CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) roda lint, Prettier, build, testes unitários e de integração (com um PostgreSQL 16 descartável) e e2e em pushes e pull requests para a `main`. O CD ([.github/workflows/cd.yml](.github/workflows/cd.yml)) gera a imagem Docker e publica no `ghcr.io` a cada push na `main` e a cada tag `v*`.
 
@@ -444,9 +461,10 @@
 - **Uma conversa encerrada não recomeça.** O telefone é único na tabela de conversas, e depois de `qualified`, `rejected`, `expired` ou `abuse` novas mensagens são recusadas. A interface contorna gerando outro número. O certo seria abrir uma nova conversa para o mesmo número.
 - **A idade é coletada, mas não entra na decisão.** Hoje só o motivo qualifica. O passo natural é calcular o prazo máximo do financiamento a partir da idade e repassar ao especialista.
 - **A qualificação compara com apenas cinco exemplos.** A busca usa o vizinho mais próximo (`topK: 1`). Um motivo legítimo que não se pareça com nenhum dos cinco fica abaixo do limiar. Ampliar a lista ou cadastrar também exemplos de motivos fracos deixaria a classificação mais robusta.
-- **O encerramento por abuso só conta mensagens ruins seguidas na mesma etapa.** Quem alterna mensagens válidas e ruins nunca atinge o limite, e as mensagens ruins não somam entre etapas. A interface de teste mostra "Encerrada por abuso", mas ainda não trava o envio, e o envio seguinte recebe o `409` com "Erro:".
+- **O encerramento por abuso só conta mensagens ruins seguidas na mesma etapa.** Quem alterna mensagens válidas e ruins nunca atinge o limite, e as mensagens ruins não somam entre etapas. A interface de teste mostra "Encerrada por abuso", mas ainda não trava o envio, e o envio seguinte recebe o `409` com "Erro:". O mesmo vale para o `403` do IP bloqueado: a interface o mostra como erro até a F05, e a página ainda não mostra o bloqueio ao carregar (F06).
 - **Duas mensagens ruins simultâneas podem passar do limite sem encerrar.** A decisão de encerrar usa a sequência lida no início do turno. Com a sequência em 1 e duas mensagens ruins chegando ao mesmo tempo, as duas vão ao agente e a sequência chega a 3 sem encerrar; a próxima mensagem ruim encerra. Nenhuma mensagem ruim se perde, porque o incremento é atômico, que é o que o PRD exige (`docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/spec.md §Assumptions`).
 - **Reenviar depois de uma falha do provedor conta como repetição.** A mensagem do lead é gravada antes de o agente rodar. Se o turno falha (`429` ou `503` do provedor, ou `500`), a sequência não muda, mas o reenvio do mesmo texto conta como repetição da mensagem que falhou. Um reenvio sozinho não encerra a conversa.
+- **O bloqueio por IP pega quem divide o IP.** Rede compartilhada (empresa, CGNAT) bloqueada por engano só sai com o desbloqueio manual descrito em "Proteção contra abuso", que o dono faz a pedido do email de contato. Não há bloqueio por faixa de IP nem proteção contra abuso distribuído entre IPs, e o bloqueio supõe que a sessão do banco use UTC (como na Neon e na CI).
 - **Os limites de uso são aproximados e não há autenticação.** Os limites só valem com `DEMO_MODE=1`. O global conta mensagens, não chamadas ao provedor (cada mensagem faz duas chamadas de chat e, quando chega o motivo, uma de embeddings). O dia é contado em UTC, enquanto a cota do Gemini zera à meia-noite do Pacífico.
 
 ## Documentação
```

## CHECKLIST

nada

## Progresso

```json
{"status": "implemented", "failure_reason": null}
```
