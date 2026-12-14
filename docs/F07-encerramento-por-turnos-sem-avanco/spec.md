# Especificação técnica: Encerramento por turnos sem avanço

## 1. Technical Overview

**What:** cada conversa ganha um contador de turnos seguidos sem avanço de etapa (`noProgressTurns`), separado da sequência de mensagens ruins da F02. O serviço passa ao grafo a etapa do início do turno, o contador e o limite (`ABUSE_NO_PROGRESS_TURNS`, padrão 6). Depois da análise, do cálculo da etapa e da validação, o grafo termina o turno sem chamar a geração quando a etapa não mudou, o roteamento não vai ao Pinecone e o contador + 1 alcança o limite; o serviço então encerra a conversa pelo encerramento da F02, com a regra `no_progress`. Abaixo do limite, o contador é gravado no fim do turno: soma 1 sem avanço, zera com avanço e não muda quando a consulta ao Pinecone falha.

**Why:** a sequência da F02 zera com qualquer mensagem válida, então intercalar um "oi" ou só falar fora do assunto nunca encerra a conversa. O contador não olha o conteúdo, e o turno que encerra custa 1 chamada de chat (a análise) em vez de 2.

**Scope:**

| Included | Excluded |
|---|---|
| Coluna `noProgressTurns` e migration aditiva | Strike por IP e bloqueio (F04, que consome o evento da F02) |
| `ABUSE_NO_PROGRESS_TURNS` com a leitura de `ABUSE_BAD_STREAK` | Texto sem sentido e a precedência `gibberish` (F03) |
| Entradas do grafo (etapa inicial, contador, limite), ponto de encerramento depois da validação e sinal de falha do Pinecone | Interface de teste (F05); aviso antes do encerramento (PRD §7) |
| Contador gravado no fim do turno, atômico; encerramento `no_progress` com contador no limite, sequência do turno e dados extraídos descartados | Mudar a sequência da F02 ou o encerramento decidido pelo código |
| Evento e log do encerramento com `turns=<n>`; README, CHANGELOG e `.env.example` | Limite total de mensagens por conversa (PRD §7) |

### PRD Traceability

| PRD block (F07) | Destino nesta spec |
|---|---|
| Consumes (encerramento e evento da F02) | §2, §5 (encerramento, evento) |
| Provides (ponto de encerramento e contador do turno, para a F03) | §2 (diagrama do grafo), §5 (estado do grafo) |
| Capabilities | §3 (D-03 a D-14), §4, §6 |
| Experience | §7 (roteiros dos testes) |
| Error Handling | §3 (D-09, D-10, D-14), §5 (erros) |

## 2. Architecture Impact

Componentes afetados: `src/agents/state/conversation-state.ts`, `src/agents/graph/funnel-graph.ts`, `src/agents/graph/nodes/abuse-close.node.ts` (novo), `src/agents/graph/nodes/query-pinecone.node.ts`, `src/agents/langgraph-agent.service.ts`, `src/conversations/abuse-closure.ts`, `src/conversations/conversations.service.ts`, `src/services/conversation.service.ts`, `prisma/schema.prisma`, `prisma/migrations/20261208000000_abuse_no_progress_turns/migration.sql`, `README.md`, `CHANGELOG.md`, `.env.example`.

Grafo com o ponto de encerramento (o roteamento ao Pinecone vem antes do teste do contador):

```mermaid
flowchart TD
    IN([mensagem do lead]) --> A["analyze (chamada 1)"]
    A --> D[detect]
    D --> V[validate]
    V -->|motivo na etapa do motivo| Q[queryPinecone]
    V -->|"etapa igual à inicial e contador + 1 >= limite"| X["abuseClose: closureRule = no_progress"]
    V -->|demais casos| G["generate (chamada 2)"]
    Q -->|score| D
    Q -->|"falha: pineconeFailed = true"| F([fim com aviso técnico])
    X --> E([fim sem resposta])
    G --> OUT([resposta])
```

Turno no serviço:

```mermaid
flowchart TD
    M[mensagem gravada] --> C{"F01 ruim e sequência + 1 >= ABUSE_BAD_STREAK?"}
    C -->|sim| F02["encerramento da F02 (0 chamadas; contador não muda)"]
    C -->|não| AG["agente com etapa inicial, noProgressTurns e limite"]
    AG -->|closureRule = no_progress| F07["closeForAbuse: no_progress, contador = limite, sequência do turno"]
    AG -->|pineconeFailed| P[grava o turno sem mexer no contador]
    AG -->|demais| N["grava o turno: contador 0 se a etapa mudou, senão + 1"]
```

## 3. Technical Decisions

**Decisions and assumptions**

| ID | Decision or assumption | Source | Status | Depends on |
|----|------------------------|--------|--------|------------|
| D-01 | A funcionalidade inteira está no escopo: o PRD não separa Core e Full para F07 | PRD §6 F07; Auto-Accept Policy | decided | PRD §6 F07 |
| D-02 | Nível `medium` (vários componentes em três camadas, mudança de schema, nenhuma rota nova); zonas vermelhas: encerramento por abuso (`src/conversations/`, `src/services/conversation.service.ts`, grafo), chamadas ao LLM (`src/agents/`) e migrations | `references/feature-template.md`; `.claude/rules/zonas-vermelhas.md` | decided | PRD §6 F07 |
| D-03 | Coluna `noProgressTurns INTEGER NOT NULL DEFAULT 0` em `conversations`, na migration `20261208000000_abuse_no_progress_turns`, ao lado de `badStreak` | PRD §6 F07 (Dados novos); padrão da F02 (`20261204000000_abuse_bad_streak`) | decided | PRD §6 F07 |
| D-04 | `DEFAULT_ABUSE_NO_PROGRESS_TURNS = 6` e `getAbuseNoProgressTurnsLimit()` em `src/conversations/abuse-closure.ts`, com a mesma leitura de `getAbuseBadStreakLimit()` (`trim()`, `/^\d+$/`, inteiro seguro maior ou igual a 1, senão o padrão), lida a cada mensagem pelo serviço. Extrair um auxiliar comum às duas leituras é refatoração não pedida (Regra 19) | PRD §6 F07 (Limite); código da F02; `arquitetura.md` (configuração num ponto) | decided | PRD §6 F07 |
| D-05 | O estado do grafo ganha as entradas `turnStartStep`, `noProgressTurns` e `noProgressLimit` e as saídas `closureRule` (`"no_progress"` ou `null`) e `pineconeFailed` (booleano), cada uma com canal declarado em `createFunnelGraph` (o `StateGraph` só carrega canais declarados) | PRD §6 F07 (Dados que o grafo recebe, Sinal de falha do Pinecone); `arquitetura.md` | decided | PRD §6 F07 |
| D-06 | Ponto de encerramento: nó `abuseClose` (`src/agents/graph/nodes/abuse-close.node.ts`), que devolve `{ closureRule: "no_progress" }` e liga a `END`. O roteamento depois de `validate` testa, nesta ordem: motivo na etapa do motivo → `queryPinecone`; `shouldCloseForNoProgress(state)` (etapa igual a `turnStartStep`, limite definido e `noProgressTurns + 1 >= noProgressLimit`) → `abuseClose`; senão `generate`. Alternativa: testar dentro de `generate`, que teria de saber do abuso e não daria à F03 um ponto próprio | PRD §6 F07 (Momento do encerramento, Turno que vai ao Pinecone, Provides) | decided | PRD §6 F07 |
| D-07 | Avanço de etapa no serviço: `agentState.funnelStep !== conversation.funnelStep` (etapa lida no início do turno), a mesma comparação que a F02 usa para zerar a sequência | PRD §6 F07 (Avanço de etapa); código da F02 | decided | PRD §6 F07 |
| D-08 | `queryPineconeNode` devolve `pineconeFailed: true` junto do aviso técnico quando a consulta falha por motivo que não é do provedor; o serviço não grava o contador nesse turno. A sequência da F02 segue como hoje | PRD §6 F07 (Sinal de falha do Pinecone) | decided | PRD §6 F07 |
| D-09 | No turno sem encerramento, o contador vai no mesmo `updateConversation` da sequência: `0` se a etapa mudou, `{ increment: 1 }` (atômico no PostgreSQL) se não, e ausente se `pineconeFailed`. Falha antes desse ponto (provedor, banco) não grava nada | PRD §6 F07 (Regras do contador, Error Handling); Regras 3 e 4 | decided | PRD §6 F07 |
| D-10 | Encerramento `no_progress`: o serviço chama o `closeForAbuse` privado da F02 com a regra `no_progress`, a sequência calculada pela F02 (`badStreak + 1` para mensagem ruim, `0` para válida; a etapa não avançou) e `turns = limite`. `ConversationService.closeForAbuse` ganha um 5º parâmetro opcional `noProgressTurns`, gravado na mesma transação; a F02 não o passa, então o encerramento decidido pelo código não muda o contador. Nome, idade e motivo extraídos no turno não são gravados, e a resposta usa a conversa lida no início do turno. Se a transação falha, a resposta é 500 e nada muda | PRD §6 F07 (Encerramento, Valores gravados, Error Handling); `dados.md`; Regras 3, 4 e 5 | decided | PRD §6 F07 |
| D-11 | `AbuseRule` ganha `"no_progress"`; `AbuseClosedEvent` ganha `turns?: number`, presente só no encerramento `no_progress`. `streak` continua obrigatório (a sequência gravada); a F04 usa só `conversationId` e `finishedAt` | PRD §6 F07 (Evento de encerramento); código da F02 | decided | PRD §6 F02, F07 |
| D-12 | `abuseClosureLogLine` escreve `rule=no_progress turns=<n>` no lugar de `rule=<regra> streak=<n>` quando a regra é `no_progress`; as outras regras não mudam | PRD §6 F07 (Log); Regra 9 | decided | PRD §6 F07 |
| D-13 | `LangGraphAgentService.processMessage` recebe `noProgressTurns` e `noProgressLimit` opcionais em `currentState` (ausentes, o grafo nunca encerra por turnos, e os chamadores e testes atuais continuam valendo) e devolve `closureRule` e `pineconeFailed` | PRD §6 F07 (Dados que o grafo recebe); código atual | decided | PRD §6 F07 |
| D-14 | Comparação `>=`: dois turnos simultâneos que leem o contador em limite − 2 podem deixá-lo no limite sem encerrar; o próximo turno sem avanço encerra e grava o limite. Nenhum turno se perde, como pede o PRD | PRD §6 F07 (Error Handling) | assumed | PRD §6 F07 |
| D-15 | Dublês: nos testes do grafo e do serviço, a fábrica `createChatModel` é substituída (como em `funnel-graph.spec.ts`) e a análise é a chamada cujo prompt contém "Retorne APENAS um objeto JSON com as chaves exatas"; o `RagService` é substituído. A sonda mostra que só o prompt da análise traz essa frase | `testes.md` (LLM mockado e chamadas contadas); código; Baseline probes | decided | PRD §4 |
| D-16 | Superfícies do contrato: `HTTP API`, `Service` (consumidor externo: F04, pelo evento `onAbuseClosed` da F02), `CLI` (migration) e `Documentation`, extensão do catálogo já usada no contrato da F02 | PRD §6 F07; `docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/contract.md` | decided | PRD §6 F07 |
| D-17 | Quality gates: `npm run lint`, `npm run format:check`, `npm run build`, `npm test`, `npm run test:e2e` (com `npx prisma generate` antes, como na CI) | `.claude/rules/core.md` (Comandos) | decided | PRD §6 F07 |
| D-18 | Filtro de critérios entre funcionalidades: sai do contrato o critério "Com `DEMO_MODE=1`, o encerramento por `no_progress` registra 1 strike para o hash do IP da requisição" (o strike é da F04, fora do fecho de dependências da F07). O critério da precedência fica: o trecho "gera 1 strike, não 2" é provado pelo evento de encerramento da F02 emitido uma vez (`SVC-EVENTO-02`), que é o que a F04 consome. Aprovado pelo dono em 2026-12-13: o strike do encerramento por `no_progress` é provado na F04 (`API-STRIKE-01` a `API-STRIKE-03`) | SKILL.md Step 4.3; PRD §8; PRD §9 F04 ("O strike vem do evento de encerramento de F02") | decided | PRD §9 F07 |
| D-19 | A migration é aplicada na Neon pelo dono antes do merge (estágio `(owner)` do plano), como manda o passo de deploy do README | PRD §6 F07 (Dados novos); `dados.md`; `zonas-vermelhas.md` | decided | PRD §6 F07 |
| D-20 | Documentação: README (subseção "Proteção contra abuso", "Funcionalidades", tabela de variáveis, diagrama do grafo com o nó `abuseClose`, caminho da requisição e, em "Limitações conhecidas e próximos passos", a frase "Quem alterna mensagens válidas e ruins nunca atinge o limite", que a F07 torna falsa), CHANGELOG em `[Unreleased]` e `ABUSE_NO_PROGRESS_TURNS=6` no `.env.example` | PRD §6 F07 (Documentação); Regra 23 | decided | PRD §6 F07 |
| D-21 | Preparação para a F03: `closureRule` só admite `"no_progress"`; a F03 acrescenta `"gibberish"` e a precedência no mesmo nó | PRD §6 F03, F07 | decided | PRD §6 F03 |
| D-22 | As sondas rodaram no Node 24.11.1, o único instalado; a CI usa o Node 20 | ambiente | assumed | — |

**Project rules applied**

| Rule | Component | How this spec honors it | Contract item |
|------|-----------|-------------------------|---------------|
| `regras-inviolaveis.md` Regra 1 | contador em `conversations.service.ts` | O contador ignora a classificação; mensagem fora do assunto soma 1 | API-ENCERRAMENTO-01 |
| `regras-inviolaveis.md` Regra 3 | `conversations.service.ts`, `conversation.service.ts` | D-09 e D-10: soma, zera, exceções do Pinecone e da F02, incremento atômico | API-CONTADOR-01 |
| `regras-inviolaveis.md` Regra 4 | `conversations.service.ts` | Erro do provedor ou do banco não grava o contador | API-FALHAS-02 |
| `regras-inviolaveis.md` Regra 5 | grafo e serviço | 1 chamada no encerramento `no_progress`; a F02 vem antes e encerra uma vez só | API-PRECEDENCIA-01 |
| `regras-inviolaveis.md` Regra 6 | `closeForAbuse` | Mesma despedida fixa da F02 | API-ENCERRAMENTO-01 |
| `regras-inviolaveis.md` Regra 8 | conversa `abuse` | A recusa por status da F02 não muda: a conversa encerrada por `no_progress` recebe 409 | — comportamento da F02, que a F07 não muda; coberto no contrato da F02 (`API-ENCERRADA-01`) |
| `regras-inviolaveis.md` Regra 9 | `abuseClosureLogLine` | `turns=<n>` sem `streak`, sem conteúdo | API-ENCERRAMENTO-03 |
| `regras-inviolaveis.md` Regras 16, 20, 21 e 22 | entrega | TDD (§7), gates do contrato, um commit por estágio do plano, revisão de contexto novo | — processo; nenhuma superfície observa |
| `regras-inviolaveis.md` Regra 23 / `documentacao.md` | README, CHANGELOG | D-20; diagramas em Mermaid com rótulos entre aspas | DOC-DOCUMENTACAO-01 |
| `regras-inviolaveis.md` Regra 28 | testes e contrato | Nomes e telefones sintéticos | — conferido na revisão |
| `limites-criticos.md` (`ABUSE_NO_PROGRESS_TURNS`) | `abuse-closure.ts` | D-04 | API-LIMITE-01 |
| `limites-criticos.md` (chamadas por turno) | grafo | 2 no turno normal, 1 com falha do Pinecone, 1 ou 0 no encerramento | API-PINECONE-01 |
| `zonas-vermelhas.md` (três zonas) | grafo, serviço, migration | Menor mudança; teste de classe com semente fixa e controles negativos (§7); entrega marcada zona vermelha | — revisão humana; nenhuma superfície observa |
| `arquitetura.md` (camadas; o grafo recebe etapa, contador e limite) | `src/agents/` | D-05, D-13: o agente não lê ambiente nem banco; quem grava é o serviço | — conferido na revisão e nos testes de unidade do grafo |
| `convencoes-typescript.md` | código novo | Constante nomeada, tipos de retorno, sem `any` novo sem comentário | — conferido pelo lint e na revisão |
| `dados.md` (migration aditiva) | `prisma/migrations/` | D-03 | CLI-MIGRACAO-01 |
| `dados.md` (gravação de uma vez; contador no limite; extração descartada) | `closeForAbuse` | D-10 | API-ENCERRAMENTO-05 |
| `ia-e-prompts.md` (orçamento de chamadas; o LLM não decide o abuso) | grafo | A etapa e o encerramento são do código; prompts não mudam | API-ENCERRAMENTO-01 |
| `integracoes.md` (falha do provedor traduzida, sem gravar o contador) | serviço | D-09 | API-FALHAS-02 |
| `testes.md` (LLM mockado, chamadas contadas, visitante legítimo) | testes | D-15; §7 | API-LEGITIMO-01 |

### Baseline probes

| Item | Claim | Command | Observed (copied) | Verdict |
|------|-------|---------|-------------------|---------|
| API-CONTADOR-01 a 03, API-ENCERRAMENTO-01 a 05, API-PRECEDENCIA-01, API-PINECONE-01, API-LIMITE-01, API-LEGITIMO-01, SVC-EVENTO-01 e 02 (precondição) | O classificador da F01 e a sequência da F02 dão às mensagens dos roteiros a classificação e a sequência que os itens supõem | `node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js` | `SEQ CASO_REGISTRADO: 1:valid:0 … 6:valid:0`; `SEQ PRECEDENCIA: 1:valid:0 2:valid:0 3:valid:0 4:no_text:1 5:no_text:2 6:no_text:3`; `SEQ ZERA_COM_VALIDA: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:valid:0 6:valid:0 7:repetition:1`; `SEQ NOME_NAO_GRAVADO: … 6:valid:0 7:repetition:1`; `SEQ LIMITE_8`, `ZERA_COM_AVANCO`, `PINECONE`, `SIMULTANEAS` e `README_1` a `README_4`: todas `valid:0` | holds |
| Itens de `HTTP API` e `Service` (precondição) | Com os dublês do modelo de chat e do RAG, o grafo atual mantém ou avança a etapa como os itens supõem, e só o prompt da análise traz a frase que o dublê usa | `node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js` | `G1 oi em collect_name: etapa collect_name -> collect_name; … analise=1; geracao=1`; `G2 Renato …: -> collect_age`; `G3 35 …: -> collect_purchase_reason`; `G4 35 em collect_purchase_reason: -> collect_purchase_reason; … rag=0`; `G5b …: collect_age -> collect_age; … name=Carlos`; `G8 motivo forte: -> qualified`; `G9 motivo vago: -> rejected`; `G10 …: geracao=0; rag=1; resposta=AVISO_PINECONE`; `G11 oi com motivo gravado …: geracao=0; rag=1; resposta=AVISO_PINECONE`; `PROMPT analise contem marca=true; analise cita a mensagem do turno=true; geracao contem marca=false` | holds |
| API-FALHAS-01 e 02 (precondição) | Análise sem JSON não lança e segue para a geração; erro do provedor na análise sobe e vira 429 ou 503 | `node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js` | `G6 analise sem JSON em collect_name: … -> collect_name; … analise=1; geracao=1`; `G7 … 429: rejeitou; HTTP 429 "O provedor de IA está recebendo muitas requisições agora. Tente novamente em alguns minutos."; analise=1; geracao=0`; `G7b … insufficient_quota: rejeitou; HTTP 503 "Demonstração temporariamente indisponível: o provedor de IA está sem crédito. Tente novamente mais tarde."` | holds |
| API-ENCERRAMENTO-06, API-PRECEDENCIA-01, SVC-EVENTO-02 (precondição e ausências) | O guard deixa a requisição chegar ao serviço sem `DEMO_MODE` e com `DEMO_MODE=1` e limites altos; a mensagem ruim que completa a sequência é encerrada pela F02 antes do agente, com 0 chamadas, um evento sem `turns` e uma linha de log sem `turns=` | `node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js` | `GUARD sem DEMO_MODE: canActivate=true; contadores=0`; `GUARD DEMO_MODE=1 limites altos, 6a mensagem: canActivate=true; contadores=3`; `G13 precedencia F02: status=abuse; analise=0; geracao=0; eventos=1; turns no evento=false; log=Conversa encerrada por abuso conversationId=c-prec funnelStep=collect_name rule=no_text streak=3` | holds |
| API-ENCERRAMENTO-01 a 06, API-FALHAS-01 e 03, API-LIMITE-01, API-ENCERRAMENTO-03 e 05 | No 6º turno sem avanço a geração não é chamada; a linha de log não traz `streak=`; o nome extraído no turno não é gravado | `node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js` | `G1 …: geracao=1` (hoje o grafo sempre gera); `LOG hoje: Conversa encerrada por abuso conversationId=c1 funnelStep=collect_name rule=no_progress streak=0`; `G5b …: name=Carlos` (o serviço grava hoje o nome devolvido) | changed-by-feature (nó `abuseClose` e roteamento em `funnel-graph.ts`; `abuseClosureLogLine`; D-10 em `conversations.service.ts`) |
| CLI-MIGRACAO-01, API-CONTADOR-04 | As 5 migrations aplicam num PostgreSQL 16 vazio; a migration da §6 aplica num banco com conversas e deixa o contador em 0; o incremento SQL é atômico | `bash docs/F07-encerramento-por-turnos-sem-avanco/probe-f07-db.sh` | `16.16`; `5 migrations found in prisma/migrations`; `Applying migration 20261208000000_abuse_no_progress_turns`; `exit da migration da F07: 0`; `noProgressTurns\|integer\|NO\|0`; `5511900000701\|active\|collect_age\|0\|0`; `5511900000702\|abuse\|collect_purchase_reason\|3\|0`; `1`; `incrementos simultaneos: 20; valor final: 20` | changed-by-feature (migration `20261208000000_abuse_no_progress_turns`); o incremento: holds |

Os dois scripts ficaram em `docs/F07-encerramento-por-turnos-sem-avanco/` só enquanto rodaram e não fazem parte da entrega; para repetir as sondas, recrie-os nesse caminho. A sonda de banco usa um contêiner `postgres:16-alpine` descartável na porta 55447 e uma cópia temporária de `prisma/` que lê `F07_PROBE_DATABASE_URL`, nunca o `DATABASE_URL` do projeto.

**`probe-f07.js`**

```js
// probe-f07.js: sonda de base da F07 sobre o código atual (antes da F07), sem banco, sem rede e sem provedor de IA.
// Rodar da raiz do repositório:
//   node -r ts-node/register/transpile-only docs/F07-encerramento-por-turnos-sem-avanco/probe-f07.js
require("reflect-metadata");
const path = require("path");
const root = process.cwd();

// Dublê da fábrica do modelo de chat, injetado no cache de módulos antes de carregar o grafo.
const MARK = "Retorne APENAS um objeto JSON com as chaves exatas";
const NULLS = { name: null, age: null, purchaseReason: null };
const SCRIPT = {
  Renato: { name: "Renato" },
  "Meu nome é Maria Silva": { name: "Maria Silva" },
  35: { age: 35 },
  "Tenho 35 anos": { age: 35 },
  "Nasci em 15/03/1990": { age: 36 },
  "Quero sair do aluguel e ter minha casa própria": {
    purchaseReason: "Quero sair do aluguel e ter minha casa própria",
  },
  "Só estou pesquisando preços": { purchaseReason: "Só estou pesquisando preços" },
};
const calls = { analysis: 0, generation: 0, analysisPrompts: [], generationPrompts: [] };
let analysisOverride = null;
function turnMessage(prompt) {
  const m = prompt.match(/Mensagem do usuário: "([\s\S]*?)"\n/);
  return m ? m[1] : null;
}
const llmPath = require.resolve(path.join(root, "src/core/llm-config"));
require.cache[llmPath] = {
  id: llmPath,
  filename: llmPath,
  loaded: true,
  exports: {
    getLlmApiKey: () => process.env.LLM_API_KEY,
    createChatModel: () => ({
      invoke: async (prompt) => {
        if (prompt.includes(MARK)) {
          calls.analysis += 1;
          calls.analysisPrompts.push(prompt);
          if (analysisOverride) return analysisOverride(prompt);
          return JSON.stringify({ ...NULLS, ...(SCRIPT[turnMessage(prompt)] || {}) });
        }
        calls.generation += 1;
        calls.generationPrompts.push(prompt);
        return "Resposta do agente.";
      },
    }),
  },
};

const { LangGraphAgentService } = require(path.join(root, "src/agents/langgraph-agent.service"));
const { RAG_UNAVAILABLE_MESSAGE } = require(path.join(root, "src/agents/graph/nodes/query-pinecone.node"));
const { mapProviderError } = require(path.join(root, "src/core/provider-errors"));
const { classifyMessage } = require(path.join(root, "src/conversations/message-classifier"));
const { previousLeadContent, abuseClosureLogLine } = require(path.join(root, "src/conversations/abuse-closure"));
const { MessageProtectionGuard } = require(path.join(root, "src/conversations/message-protection.guard"));

console.error = () => {}; // a falha de análise e a do Pinecone registram linhas de erro esperadas

const rag = { calls: 0, mode: "table" };
const ragService = {
  isQualified: async (reason) => {
    rag.calls += 1;
    if (rag.mode === "fail") throw new Error("pinecone indisponível");
    return reason === "Quero sair do aluguel e ter minha casa própria";
  },
};
const agent = new LangGraphAgentService(ragService);

async function turn(label, history, state) {
  calls.analysis = 0;
  calls.generation = 0;
  rag.calls = 0;
  const messages = history.map((content) => ({ role: "user", content }));
  try {
    const r = await agent.processMessage("5511900000000", messages, state);
    const resp = r.response === RAG_UNAVAILABLE_MESSAGE ? "AVISO_PINECONE" : r.response;
    console.log(
      `${label}: etapa ${state.funnelStep} -> ${r.funnelStep}; qualified=${r.qualified}; name=${r.name}; ` +
        `analise=${calls.analysis}; geracao=${calls.generation}; rag=${rag.calls}; resposta=${resp}`,
    );
  } catch (e) {
    const http = mapProviderError(e);
    console.log(
      `${label}: rejeitou; HTTP ${http ? http.getStatus() + ' "' + http.message + '"' : "sem traducao"}; ` +
        `analise=${calls.analysis}; geracao=${calls.generation}`,
    );
  }
}

const NAME = { name: null, age: null, purchaseReason: null, qualified: null, funnelStep: "collect_name" };
const AGE = { ...NAME, name: "Renato", funnelStep: "collect_age" };
const REASON = { ...AGE, age: 35, funnelStep: "collect_purchase_reason" };
const README_STATE = { ...REASON, name: "Maria Silva" };

function sequence(label, list) {
  let streak = 0;
  const out = list.map((content, i) => {
    const msgs = list.slice(0, i + 1).map((c, j) => ({ id: String(j), role: "user", content: c }));
    const cls = classifyMessage(content, previousLeadContent(msgs, String(i)));
    streak = cls === "valid" ? 0 : streak + 1;
    return `${i + 1}:${cls}:${streak}`;
  });
  console.log(`SEQ ${label}: ${out.join(" ")}`);
}

(async () => {
  await turn("G1 oi em collect_name", ["oi"], NAME);
  await turn("G2 Renato em collect_name", ["oi", "Renato"], NAME);
  await turn("G3 35 em collect_age", ["Renato", "35"], AGE);
  await turn("G4 35 em collect_purchase_reason", ["Renato", "35", "35"], REASON);
  await turn("G5 Me chamo Carlos em collect_age (analise devolve o nome)", ["Renato", "Me chamo Carlos"], {
    ...AGE,
  });
  analysisOverride = () => JSON.stringify({ ...NULLS, name: "Carlos" });
  await turn("G5b Me chamo Carlos em collect_age, analise com name Carlos", ["Renato", "Me chamo Carlos"], AGE);
  analysisOverride = () => "isso não é JSON";
  await turn("G6 analise sem JSON em collect_name", ["oi"], NAME);
  analysisOverride = () => {
    throw Object.assign(new Error("Rate limit"), { status: 429 });
  };
  await turn("G7 analise com erro de provedor 429", ["oi"], NAME);
  analysisOverride = () => {
    throw Object.assign(new Error("quota"), { status: 429, code: "insufficient_quota" });
  };
  await turn("G7b analise com erro insufficient_quota", ["oi"], NAME);
  analysisOverride = null;
  await turn("G8 motivo forte", ["Quero sair do aluguel e ter minha casa própria"], README_STATE);
  await turn("G9 motivo vago", ["Só estou pesquisando preços"], README_STATE);
  rag.mode = "fail";
  await turn("G10 motivo extraido, Pinecone falha", ["Quero sair do aluguel e ter minha casa própria"], REASON);
  await turn("G11 oi com motivo gravado, Pinecone falha", ["oi"], {
    ...REASON,
    purchaseReason: "Quero sair do aluguel e ter minha casa própria",
  });
  rag.mode = "table";

  const a = calls.analysisPrompts.length;
  calls.analysisPrompts = [];
  calls.generationPrompts = [];
  await turn("G12 prompts", ["Renato", "35", "tudo bem?"], REASON);
  console.log(
    `PROMPT analise contem marca=${calls.analysisPrompts.every((p) => p.includes(MARK))}; ` +
      `analise cita a mensagem do turno=${turnMessage(calls.analysisPrompts[0]) === "tudo bem?"}; ` +
      `geracao contem marca=${calls.generationPrompts.some((p) => p.includes(MARK))} (${a} prompts antes)`,
  );

  sequence("SEIS_VALIDAS", ["oi", "tudo bem?", "me conta uma piada", "como funciona?", "quais bancos?", "ok"]);
  sequence("CASO_REGISTRADO", ["oi", "1oy2io15", "oi", "1o2i6u1", "1o5uio1u", "tudo bem?"]);
  sequence("PRECEDENCIA", ["oi", "tudo bem?", "ok", "😀", "👍👍👍", "(*&%"]);
  sequence("ZERA_COM_VALIDA", ["Renato", "35", "35", "35", "Por que precisa da idade?", "35", "35"]);
  sequence("NOME_NAO_GRAVADO", ["Renato", "oi", "tudo bem?", "ok", "como funciona?", "Me chamo Carlos", "Me chamo Carlos"]);
  sequence("ZERA_COM_AVANCO", [
    "oi", "tudo bem?", "ok", "como funciona?", "Renato",
    "oi", "tudo bem?", "ok", "como funciona?", "quais bancos?", "me conta uma piada",
  ]);
  sequence("LIMITE_8", ["oi", "tudo bem?", "me conta uma piada", "como funciona?", "quais bancos?", "ok", "entendi", "hmm"]);
  sequence("PINECONE", [
    "Renato", "35", "oi", "tudo bem?", "ok", "como funciona?", "quais bancos?",
    "Quero sair do aluguel e ter minha casa própria", "oi",
  ]);
  sequence("SIMULTANEAS", ["oi", "tudo bem?", "como funciona?"]);
  sequence("README_1", ["Oi", "Meu nome é Maria Silva", "Tenho 35 anos", "Quero sair do aluguel e ter minha casa própria"]);
  sequence("README_2", ["Oi", "Meu nome é Maria Silva", "Tenho 35 anos", "Só estou pesquisando preços"]);
  sequence("README_3", ["Oi", "Meu nome é Maria Silva", "Nasci em 15/03/1990", "Quero sair do aluguel e ter minha casa própria"]);
  sequence("README_4", [
    "Oi", "Meu nome é Maria Silva", "Por que precisa da minha idade?", "Tenho 35 anos",
    "Quero sair do aluguel e ter minha casa própria",
  ]);

  // Precedência da F02 no serviço atual, com persistência em memória e o grafo real com o dublê.
  const { ConversationsService } = require(path.join(root, "src/conversations/conversations.service"));
  const history = ["oi", "tudo bem?", "ok", "😀", "👍👍👍", "(*&%"].map((content, i) => ({
    id: `m${i + 1}`, role: "user", content,
  }));
  const fakePersistence = {
    findOrCreateConversation: async (phoneNumber) => ({
      id: "c-prec", phoneNumber, status: "active", funnelStep: "collect_name", badStreak: 2,
      name: null, age: null, purchaseReason: null, qualified: null,
    }),
    createMessage: async () => ({ id: "m6" }),
    getMessages: async () => history,
    closeForAbuse: async () => true,
    updateConversation: async () => ({}),
  };
  const warns = [];
  const originalWarn = console.warn;
  console.warn = (line) => warns.push(line);
  const events = [];
  calls.analysis = 0;
  calls.generation = 0;
  const prec = await new ConversationsService(fakePersistence, agent).processMessage("5511900000737", "(*&%", {
    onAbuseClosed: (e) => events.push(e),
  });
  console.warn = originalWarn;
  console.log(
    `G13 precedencia F02: status=${prec.conversation.status}; analise=${calls.analysis}; geracao=${calls.generation}; ` +
      `eventos=${events.length}; turns no evento=${"turns" in events[0]}; log=${warns.join(" | ")}`,
  );

  console.log(
    "LOG hoje: " +
      abuseClosureLogLine({ conversationId: "c1", funnelStep: "collect_name", rule: "no_progress", streak: 0 }),
  );

  process.env.LLM_API_KEY = "sk-test-f07";
  process.env.PINECONE_API_KEY = "pcsk_test_f07";
  const ctx = { switchToHttp: () => ({ getRequest: () => ({ headers: {}, ip: "203.0.113.7" }) }) };
  let hits = 0;
  const usage = { hit: async () => { hits += 1; return 6; }, purgeOlderThanDays: async () => {} };
  delete process.env.DEMO_MODE;
  const g1 = await new MessageProtectionGuard(usage).canActivate(ctx);
  console.log(`GUARD sem DEMO_MODE: canActivate=${g1}; contadores=${hits}`);
  hits = 0;
  Object.assign(process.env, {
    DEMO_MODE: "1",
    RATE_LIMIT_IP_PER_MINUTE: "100",
    RATE_LIMIT_IP_PER_DAY: "1000",
    RATE_LIMIT_DAILY_TOTAL: "1000",
  });
  const g2 = await new MessageProtectionGuard(usage).canActivate(ctx);
  console.log(`GUARD DEMO_MODE=1 limites altos, 6a mensagem: canActivate=${g2}; contadores=${hits}`);
})();
```

**`probe-f07-db.sh`**

```bash
#!/usr/bin/env bash
# probe-f07-db.sh: sonda de base da F07 com um PostgreSQL 16 descartável (Docker).
# Não usa o DATABASE_URL do projeto: a cópia temporária do schema lê F07_PROBE_DATABASE_URL.
# Rodar da raiz do repositório: bash docs/F07-encerramento-por-turnos-sem-avanco/probe-f07-db.sh
set -u
NAME=f07-probe-pg
PORT=55447
export F07_PROBE_DATABASE_URL="postgresql://probe:probe@localhost:${PORT}/probe"
tmp="$(mktemp -d)"
cleanup() { docker stop "$NAME" >/dev/null 2>&1; rm -rf "$tmp"; }
trap cleanup EXIT

docker run -d --rm --name "$NAME" -e POSTGRES_USER=probe -e POSTGRES_PASSWORD=probe \
  -e POSTGRES_DB=probe -p "${PORT}:5432" postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U probe -d probe >/dev/null 2>&1 && break
  sleep 1
done
sleep 2
psql() { docker exec -i "$NAME" psql -U probe -d probe -At "$@"; }
psql -c "show server_version" | cut -d' ' -f1

cp -r prisma "$tmp/prisma"
sed -i 's/env("DATABASE_URL")/env("F07_PROBE_DATABASE_URL")/' "$tmp/prisma/schema.prisma"
npx prisma migrate deploy --schema "$tmp/prisma/schema.prisma" 2>&1 | grep -E "migrations found|successfully applied|Error"

psql <<'SQL'
INSERT INTO conversations (id, "phoneNumber", status, "funnelStep", name, "badStreak", "lastActivity", "finishedAt")
VALUES ('00000000-0000-0000-0000-000000000701', '5511900000701', 'active', 'collect_age', 'Ana', 0, now(), NULL),
       ('00000000-0000-0000-0000-000000000702', '5511900000702', 'abuse', 'collect_purchase_reason', 'Bruno', 3, now(), now());
INSERT INTO messages (id, "conversationId", role, content)
VALUES ('00000000-0000-0000-0000-000000000711', '00000000-0000-0000-0000-000000000701', 'user', 'Ana');
SQL

mkdir -p "$tmp/prisma/migrations/20261208000000_abuse_no_progress_turns"
cat > "$tmp/prisma/migrations/20261208000000_abuse_no_progress_turns/migration.sql" <<'SQL'
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN "noProgressTurns" INTEGER NOT NULL DEFAULT 0;
SQL
npx prisma migrate deploy --schema "$tmp/prisma/schema.prisma" 2>&1 | grep -E "Applying migration|successfully applied|Error"
echo "exit da migration da F07: ${PIPESTATUS[0]}"
psql -c "select column_name||'|'||data_type||'|'||is_nullable||'|'||column_default from information_schema.columns where table_name='conversations' and column_name='noProgressTurns'"
psql -c "select \"phoneNumber\"||'|'||status||'|'||\"funnelStep\"||'|'||\"badStreak\"||'|'||\"noProgressTurns\" from conversations order by \"phoneNumber\""
psql -c "select count(*) from messages"

for _ in $(seq 1 20); do
  psql -c "UPDATE conversations SET \"noProgressTurns\" = \"noProgressTurns\" + 1 WHERE \"phoneNumber\" = '5511900000701'" >/dev/null &
done
wait
echo "incrementos simultaneos: 20; valor final: $(psql -c "select \"noProgressTurns\" from conversations where \"phoneNumber\" = '5511900000701'")"
```

## 4. Component Overview

**Backend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `src/agents/state/conversation-state.ts` | Modified | Estado do grafo | Campos opcionais `turnStartStep`, `noProgressTurns`, `noProgressLimit`, `closureRule`, `pineconeFailed`; tipo `GraphClosureRule = "no_progress"` |
| `src/agents/graph/nodes/abuse-close.node.ts` | New | Ponto de encerramento depois da validação | `shouldCloseForNoProgress(state): boolean` (função pura de D-06); `abuseCloseNode(state)` devolve `{ closureRule: "no_progress" }` |
| `src/agents/graph/funnel-graph.ts` | Modified | Fábrica do grafo | Canais dos cinco campos novos (último valor não nulo vence; padrão `null`/`false`); nó `abuseClose` com aresta para `END`; roteamento de D-06 |
| `src/agents/graph/nodes/query-pinecone.node.ts` | Modified | Consulta ao RAG | Na falha que não é do provedor, devolve também `pineconeFailed: true` |
| `src/agents/langgraph-agent.service.ts` | Modified | Entrada e saída do agente | Monta o estado inicial com `turnStartStep = currentState.funnelStep`, contador e limite (D-13); devolve `closureRule` e `pineconeFailed` |
| `src/conversations/abuse-closure.ts` | Modified | Regras puras do encerramento | `DEFAULT_ABUSE_NO_PROGRESS_TURNS`, `getAbuseNoProgressTurnsLimit()`, `AbuseRule` com `no_progress`, `AbuseClosedEvent.turns?`, log de D-12 |
| `src/conversations/conversations.service.ts` | Modified | Orquestração do turno | Passa contador e limite ao agente; encerra por `no_progress` (D-10); grava o contador no fim do turno (D-09) |
| `src/services/conversation.service.ts` | Modified | Persistência | `closeForAbuse(..., noProgressTurns?)` na mesma transação; `updateConversation` aceita `noProgressTurns: number \| { increment: number }` |
| `prisma/schema.prisma` | Modified | Schema | `noProgressTurns Int @default(0)` com comentário `/// Turnos seguidos sem avanço de etapa (PRD §6 F07).` |

**Database:**

| Migration File | Tables Affected | Operation | Notes |
|----------------|-----------------|-----------|-------|
| `prisma/migrations/20261208000000_abuse_no_progress_turns/migration.sql` | `conversations` | ALTER (ADD COLUMN) | Aditiva; conversas existentes ficam com 0; aplicada na Neon antes do merge |

**Documentação:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `README.md` | Modified | Documentação do projeto | Itens de D-20 |
| `CHANGELOG.md` | Modified | Histórico | `[Unreleased]` com a regra `no_progress`, a variável e a migration |
| `.env.example` | Modified | Exemplo de ambiente | `ABUSE_NO_PROGRESS_TURNS=6` depois de `ABUSE_BAD_STREAK=3` |

## 5. API Contracts

**Endpoint:** `POST /conversations/:phoneNumber/messages` (sem autenticação; guard e `ValidationPipe` como hoje). A requisição não muda. A resposta do encerramento por `no_progress` é a da F02: 200, `type: "text"`, a despedida fixa em `content` e a conversa lida no início do turno, com `status: "abuse"` (variáveis não coletadas ficam de fora).

**Request Example:**
```json
{ "content": "ok" }
```

**Response Example (encerramento no 6º turno sem avanço, etapa do nome):**
```json
{
  "type": "text",
  "content": "Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!",
  "conversation": {
    "phoneNumber": "5511900000731",
    "status": "abuse",
    "funnelStep": "collect_name",
    "variables": {}
  }
}
```

**Error Codes (sem código novo):**

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `MSG_PROVIDER_RATE_LIMIT` / `MSG_PROVIDER_NO_CREDIT` | 429 / 503 | Falha do provedor na análise; contador não gravado |
| `MSG_TURN_FAILED` | 500 | Falha do banco ao gravar o encerramento; contador não muda, a geração não é chamada |
| `MSG_CONVERSATION_FINISHED` | 409 | Nova mensagem para conversa `abuse` (F02) |

**Contratos internos:**

| Contrato | Forma |
|---|---|
| Entrada do agente | `processMessage(phone, messages, { name, age, purchaseReason, qualified, funnelStep, noProgressTurns?, noProgressLimit? })` |
| Saída do agente | `ConversationState` com `closureRule: "no_progress" \| null` e `pineconeFailed: boolean` |
| Persistência | `closeForAbuse(conversationId, streak, finishedAt, farewell, noProgressTurns?)` devolve `boolean` (falso: outra requisição já encerrou → 409, como na F02) |
| Evento (`onAbuseClosed`) | `{ conversationId, finishedAt, funnelStep, rule: "no_progress", streak, turns }`; nas regras da F02, sem `turns` |
| Log | `Conversa encerrada por abuso conversationId=<id> funnelStep=<etapa> rule=no_progress turns=<n>` |

## 6. Data Model

**Table: `conversations`** (coluna nova)

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `noProgressTurns` | `integer` | No | `0` | Turnos seguidos sem avanço de etapa; gravado no fim do turno sem erro, com o limite no encerramento `no_progress` |

Sem índice nem restrição nova: a coluna só é lida e gravada pela chave da conversa.

**Migration:**
```sql
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN "noProgressTurns" INTEGER NOT NULL DEFAULT 0;
```

## 7. Testing Strategy

TDD (Regra 20): cada teste abaixo nasce vermelho pelo motivo certo. O LLM é sempre o dublê de D-15, e o caminho que não deve gerar resposta usa um dublê de geração que falha se for chamado.

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `src/agents/graph/nodes/abuse-close.node.spec.ts` | Unit | `shouldCloseForNoProgress`, `abuseCloseNode` | 100% |
| `src/agents/graph/funnel-graph.spec.ts` | Unit | roteamento com o ponto de encerramento | caminhos novos |
| `src/agents/graph/nodes/query-pinecone.node.spec.ts` | Unit | `pineconeFailed` | caminho novo |
| `src/agents/langgraph-agent.service.spec.ts` | Unit | entrada e saída de D-13 | caminhos novos |
| `src/conversations/abuse-closure.spec.ts` | Unit | limite e log | 100% |
| `src/conversations/conversations.service.spec.ts` | Unit | contador e encerramento no turno | ramos novos |
| `src/conversations/no-progress.class.spec.ts` | Unit (classe, zona vermelha) | contador e encerramento | lote inteiro |
| `src/services/conversation.service.spec.ts` | Unit | `closeForAbuse` e `updateConversation` | ramos novos |
| `test/integration/conversations.db.integration.spec.ts` | Integração (Postgres, `TEST_DATABASE_URL`) | transação, incremento atômico | casos novos |
| `src/core/prisma/prisma-migrations.spec.ts` | Unit | migration nova | caso novo |

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `encerra quando a etapa não mudou e o contador + 1 alcança o limite` | `shouldCloseForNoProgress` | verdadeiro em limite − 1, falso em limite − 2, falso com etapa diferente, falso sem limite |
| `vai ao Pinecone antes de testar o contador` | grafo com motivo e contador 5 | `rag` chamado, `closureRule` nulo, 0 gerações |
| `termina sem gerar no 6º turno sem avanço` | grafo, `collect_name`, contador 5 | `closureRule = "no_progress"`, 1 análise, 0 gerações |
| `marca pineconeFailed na falha que não é do provedor` | nó do Pinecone | `pineconeFailed` verdadeiro com o aviso técnico; erro de provedor continua subindo |
| `lê ABUSE_NO_PROGRESS_TURNS como ABUSE_BAD_STREAK` | `getAbuseNoProgressTurnsLimit` | `8`, `" 8 "` → 8; `abc`, `0`, `-2`, `2.5`, vazio, `1e2`, `0x5`, acima do inteiro seguro → 6 |
| `escreve turns sem streak no encerramento no_progress` | `abuseClosureLogLine` | linha exata de §5; regras da F02 inalteradas |
| `soma, zera e preserva o contador` | serviço | `{ increment: 1 }` sem avanço, `0` com avanço, ausente com `pineconeFailed` |
| `encerra por no_progress com o limite, a sequência do turno e sem os dados extraídos` | serviço | `closeForAbuse(id, 1, data, despedida, 6)`; nome extraído ausente da gravação; evento com `turns` |
| `a precedência da F02 não muda o contador` | serviço | `closeForAbuse` sem o 5º argumento; 0 chamadas ao agente |
| `falha do provedor e do banco não gravam o contador` | serviço | nenhuma escrita do contador; 500 sem geração |
| `lote com semente fixa segue o modelo de referência` | teste de classe | conversas geradas (mensagens válidas, ruins, fora do assunto, avanços, falhas do Pinecone e da análise) comparadas a um modelo escrito a partir do PRD §6 F07; os controles negativos (contador ignorado, limite deslocado em 1, falha do Pinecone contando) reprovam; um destino de log que falha não desfaz o encerramento |
| `encerra uma vez e grava o limite na transação` / `dois turnos simultâneos somam 2` | integração | `noProgressTurns` no banco; uma despedida |
| `aplica a migration da F07 com conversas existentes` | migrations | coluna e padrão 0 |

Os roteiros de ponta a ponta (seis mensagens válidas, caso registrado, visitante legítimo, Pinecone falhando) são os do PRD §6 F07, Experience, rodados com o `ConversationsService` real, os dublês de D-15 e o banco de teste.
