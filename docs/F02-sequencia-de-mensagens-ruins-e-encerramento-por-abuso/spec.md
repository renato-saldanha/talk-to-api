# Especificação técnica: Sequência de mensagens ruins e encerramento por abuso

## 1. Technical Overview

**What:** a cada mensagem do lead numa conversa ativa, `ConversationsService.processMessage` passa a classificar a mensagem com o classificador da F01 (`classifyMessage`), a manter na conversa um contador de mensagens ruins seguidas (`badStreak`) e a encerrar a conversa quando uma mensagem ruim faz a sequência alcançar o limite `ABUSE_BAD_STREAK` (padrão 3). O encerramento acontece antes de chamar o agente: grava, numa transação, o status novo `abuse`, `finishedAt`, `lastActivity`, a sequência final e a despedida fixa como mensagem do assistente, registra um `console.warn` sem o conteúdo das mensagens e devolve a despedida no formato atual da resposta, com HTTP 200. Depois disso, a conversa responde 409 como as conversas `qualified` e `rejected`. Uma migration aditiva cria o valor `abuse` no enum `Status` e a coluna `badStreak`.

**Why:** o abuso lento passa pelo limite por minuto, e cada turno processado faz duas chamadas de chat com o histórico inteiro. A decisão de encerrar precisa sair do código, antes do agente, para que o turno que encerra faça 0 chamadas ao LLM e possa ser testado com o agente mockado. Gravar a sequência na conversa, e não em memória, mantém a regra correta em instâncias serverless diferentes, e o incremento atômico no banco evita perder mensagens ruins enviadas ao mesmo tempo. O encerramento parametrizado pela regra e o evento de encerramento preparam a F03 e a F04 sem que elas precisem reescrever o fluxo.

**Scope:**

**Included:**
- Migration aditiva `20261204000000_abuse_bad_streak`: valor `abuse` no enum `Status` e coluna `badStreak` (inteiro, não nulo, padrão 0) em `conversations`. As conversas existentes ficam com sequência 0.
- Limite `ABUSE_BAD_STREAK`, lido a cada mensagem: inteiro decimal maior ou igual a 1; qualquer outro valor, ou a variável ausente, vale 3.
- Escolha da mensagem anterior de referência para a F01: a última mensagem do lead, anterior à mensagem atual, que tem letra ou número (mensagens `no_text` são puladas), ou nenhuma.
- Regras da sequência a cada mensagem do lead numa conversa ativa: mensagem ruim (`repetition` ou `no_text`) soma 1; mensagem válida zera; etapa do funil que mudou no turno zera, mesmo com mensagem ruim; a sequência só é gravada quando o turno termina sem erro, na mesma escrita que grava variáveis e etapa, com incremento atômico.
- Encerramento decidido pelo código: mensagem ruim com sequência atual + 1 maior ou igual ao limite encerra antes do agente, com 0 chamadas ao LLM.
- Gravação do encerramento numa transação: status `abuse`, etapa inalterada, `badStreak` com a sequência final, `finishedAt` e `lastActivity` com o mesmo instante e a despedida fixa como mensagem do assistente. Se a conversa já não estiver ativa quando a transação roda (encerrada por outra requisição simultânea), nada é gravado e a resposta é 409.
- Despedida fixa, sem LLM: os dois parágrafos do PRD unidos por uma linha em branco.
- Resposta do encerramento: HTTP 200, no formato atual (`type`, `content`, `conversation` com telefone, status `abuse`, etapa e variáveis coletadas).
- Rota `POST /conversations/:phoneNumber/messages` responde 200 em todo turno processado (hoje responde 201, o padrão do Nest para POST).
- Depois do encerramento: nova mensagem recebe 409 com "Esta conversa já foi encerrada e não aceita novas mensagens.", sem gravar a mensagem e sem chamar o agente; a expiração por inatividade não altera uma conversa `abuse`; `GET /conversations/:phoneNumber/status` devolve `abuse`.
- A regra vale em qualquer ambiente, com ou sem `DEMO_MODE`.
- Log: uma linha `console.warn` por encerramento, depois da transação confirmada, com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo de nenhuma mensagem.
- Evento de encerramento para a F04: parâmetro opcional `onAbuseClosed` em `processMessage`, chamado uma vez por encerramento com o id da conversa e o momento do encerramento (mais etapa, regra e sequência). Um erro do ouvinte não desfaz o encerramento nem muda a resposta.
- Documentação: README (seção "Proteção contra abuso", "Funcionalidades", tabela de variáveis com `ABUSE_BAD_STREAK`, caminho da requisição com a classificação e o status `abuse`, tabela de códigos com o 409 de `abuse`, status do funil e limitações), CHANGELOG (`[Unreleased]`) e `.env.example`.
- Contrato de entrada (Consumes, F01): `classifyMessage(content, previousContent?)` de `src/conversations/message-classifier.ts`, que devolve `valid`, `repetition` ou `no_text`.
- Contratos de saída (Provides):
  - para a F03: a coluna `badStreak` (sequência atual), `getAbuseBadStreakLimit()` (limite configurado), `ABUSE_FAREWELL_MESSAGE` e o encerramento parametrizado pela regra, cujo tipo `AbuseRule` já inclui `gibberish`;
  - para a F04: o evento `AbuseClosedEvent` entregue ao ouvinte `onAbuseClosed`;
  - para a F05: a resposta do encerramento (status `abuse`, etapa e despedida) no mesmo formato da resposta de mensagem.

**Excluded:**
- Texto sem sentido (`gibberish`) e o encerramento decidido pela análise: são da F03. A F02 não muda o grafo, os nós nem o prompt da análise.
- Strikes por IP, bloqueio e os campos `ipBlocked` e `blockMessage`: são da F04, que usa o ouvinte `onAbuseClosed`.
- Interface de teste (selo "Encerrada por abuso", campo travado): é da F05. Até lá, a interface mostra o status como ele chega (`abuse`) e o envio seguinte recebe o 409 com "Erro:".
- Consulta de bloqueio ao carregar a página: é da F06.
- O que o PRD põe fora do escopo: aviso antes do encerramento, despedida gerada pelo LLM, reabrir a conversa do mesmo telefone, contar mensagens ruins entre etapas e tratar como abuso mensagens fora do assunto ou ofensas.
- `docker-compose.yml`: a variável não entra no Compose, como `DEMO_MODE` e `RATE_LIMIT_*`; o padrão do código vale.

### PRD Traceability

| Bloco do PRD (F02) | Onde entra nesta spec |
|---|---|
| Consumes (F01) | Section 1 (contrato de entrada), Section 2 (diagrama) e Section 3 (mensagem anterior de referência) |
| Provides (F03, F04, F05) | Section 1 (contratos de saída) e Section 5 (resposta do encerramento e interface programática) |
| Capabilities: dados novos e migration | Section 4 (Database) e Section 6 |
| Capabilities: limite `ABUSE_BAD_STREAK` | Section 3 (leitura do limite) e Section 5 (`getAbuseBadStreakLimit`) |
| Capabilities: regras da sequência | Section 1 (Included), Section 2 (diagrama) e Section 3 (etapa que avançou, incremento atômico) |
| Capabilities: encerramento decidido pelo código, gravação, despedida e resposta | Section 2, Section 3 (transação, despedida, HTTP 200) e Section 5 |
| Capabilities: depois do encerramento, ambientes e log | Section 1 (Included), Section 3 (formato do log) e Section 5 (409 e status) |
| Capabilities: documentação | Section 4 (Documentação e configuração) |
| Experience | Section 2 (fluxo da requisição) |
| Error Handling | Section 3 (transação, sequência gravada no fim do turno, incremento atômico) e Section 5 (tabela de erros) |

## 2. Architecture Impact

Componentes afetados:
- `src/conversations/abuse-closure.ts` (novo): constantes e funções puras da regra (limite, mensagem anterior de referência, despedida, linha de log, tipos da regra e do evento).
- `src/conversations/conversations.service.ts` (modificado): classificação, decisão de encerrar antes do agente, atualização da sequência depois do agente, 409 para `abuse`, log e evento.
- `src/services/conversation.service.ts` (modificado): transação do encerramento e gravação da sequência na atualização do turno.
- `src/conversations/conversations.controller.ts` (modificado): HTTP 200 na rota de mensagens.
- `prisma/schema.prisma` e `prisma/migrations/20261204000000_abuse_bad_streak/migration.sql`: enum e coluna novos.
- `README.md`, `CHANGELOG.md` e `.env.example`: documentação.
- Sem mudança: `MessageProtectionGuard`, `LangGraphAgentService`, o grafo e os nós, `src/conversations/message-classifier.ts` e o frontend.

```mermaid
graph TD
    A["POST /conversations/:phoneNumber/messages"] --> B["MessageProtectionGuard (sem mudança)"]
    B --> C["ConversationsController.createMessage (HTTP 200)"]
    C --> D["ConversationsService.processMessage"]
    D --> E{"Status da conversa"}
    E -->|"expired"| F["410"]
    E -->|"qualified, rejected ou abuse"| G["409"]
    E -->|"active"| H["grava a mensagem do lead e carrega o histórico"]
    H --> I["previousLeadContent + classifyMessage (F01)"]
    I --> J{"Ruim e sequência + 1 >= limite?"}
    J -->|"sim"| K["ConversationService.closeForAbuse (transação)"]
    K --> L["console.warn + ouvinte onAbuseClosed (F04)"]
    L --> M["200 com a despedida fixa"]
    J -->|"não"| N["LangGraphAgentService.processMessage"]
    N --> O["updateConversation: variáveis, etapa e badStreak (+1 ou 0)"]
    O --> P["200 com a resposta do agente"]
    K --> Q[("PostgreSQL: conversations, messages")]
    O --> Q
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Onde a regra roda | Em `ConversationsService.processMessage`, depois de gravar a mensagem do lead e carregar o histórico e antes de `LangGraphAgentService.processMessage`; as partes puras ficam em `src/conversations/abuse-closure.ts`, sem `@Injectable` | Um provider Nest novo; uma regra no guard | Segue o padrão de `message-classifier.ts` e `provider-errors.ts`: funções puras testáveis sem mock. O guard não conhece a conversa, e a regra precisa valer sem `DEMO_MODE`. |
| Mensagem anterior de referência | A última mensagem do lead, anterior à atual, que tem letra ou número (`classifyMessage(conteúdo) !== "no_text"`); sem nenhuma, `null`. Mensagens `no_text` nunca servem de referência | A mensagem do lead imediatamente anterior | Com a anterior imediata, o "35" depois de "😀" seria válido, a sequência mista do PRD ("35", "😀", "35") zeraria em vez de encerrar, e alternar emoji e repetição nunca encerraria a conversa (ver Baseline probes). Uma mensagem sem texto não tem conteúdo para ser repetido. |
| Contador | Coluna `badStreak INTEGER NOT NULL DEFAULT 0` em `conversations` | Contar no histórico de mensagens a cada turno; contador em memória | Uma leitura simples por turno e um incremento atômico no banco. Na Vercel não há memória compartilhada entre instâncias. |
| Gravação da sequência | Na mesma `prisma.conversation.update` que grava variáveis e etapa no fim do turno: `{ increment: 1 }` para mensagem ruim, `0` para mensagem válida ou etapa que mudou | Gravar a sequência antes de chamar o agente | O PRD só conta o turno que termina sem erro. O `{ increment: 1 }` do Prisma vira `SET "badStreak" = "badStreak" + 1`, atômico no PostgreSQL (ver Baseline probes). |
| Etapa que avançou | `agentState.funnelStep !== conversation.funnelStep`, com a etapa lida no início do turno | Comparar a ordem das etapas | O grafo só move a etapa para a frente (`detect` e `validate`), e chegar a `qualified` ou `rejected` também é avanço. |
| Encerramento atômico | `ConversationService.closeForAbuse(conversationId, streak, finishedAt)` roda uma transação interativa: `updateMany` com `where: { id, status: active }` grava `status: abuse`, `badStreak`, `finishedAt` e `lastActivity`; se nenhuma linha mudar, devolve `false` sem gravar nada; senão grava a despedida (`role: "assistant"`) e devolve `true`. `processMessage` responde 409 com `MSG_CONVERSATION_FINISHED` quando recebe `false` | `$transaction([update, create])` sem condição; duas escritas separadas | O PRD pede a gravação "de uma vez". A condição evita duas despedidas, dois logs e dois eventos (dois strikes na F04) quando duas mensagens simultâneas completam a sequência. É o único uso de `$transaction` no código, então uma falha nesse ponto é fácil de provocar nos testes. |
| Resposta do encerramento | Montada a partir da conversa lida no início do turno (telefone, etapa e variáveis não mudam), com `status: "abuse"` e `content: ABUSE_FAREWELL_MESSAGE`, sem nova leitura do banco | Reler a conversa como no fluxo normal | Uma consulta a menos e a mesma forma de resposta. As variáveis vêm do banco, com `undefined` para as não coletadas, como hoje. |
| Código HTTP da rota de mensagens | `@HttpCode(HttpStatus.OK)` em `ConversationsController.createMessage`: todo turno processado responde 200 | 200 só no encerramento, com `@Res()` | O PRD fixa 200 para o encerramento "no formato atual", e hoje a rota responde 201 (ver Baseline probes). Mudar a rota inteira mantém um único código de sucesso. O frontend testa `response.ok`, que aceita os dois. O teste e2e que espera 201 passa a esperar 200. |
| Leitura do limite | `getAbuseBadStreakLimit()` lê `process.env.ABUSE_BAD_STREAK` a cada mensagem; aceita só `/^\d+$/` depois de `trim()` e valor maior ou igual a 1; senão devolve `DEFAULT_ABUSE_BAD_STREAK` (3) | Reaproveitar `intFromEnv` do guard (`parseInt`) | O PRD manda um valor "que não seja inteiro" cair no padrão, e `parseInt("2.5")` daria 2. Ler a cada mensagem segue o guard e deixa os testes trocarem o valor sem recriar o módulo. |
| Despedida | Constante `ABUSE_FAREWELL_MESSAGE` com os dois parágrafos do PRD unidos por `"\n\n"` | Um parágrafo só; quebra simples `"\n"` | Reproduz a linha em branco do PRD. A mesma string vai para a resposta e para o histórico. |
| Log | Depois da transação confirmada, `console.warn(abuseClosureLogLine(evento))`, que gera `Conversa encerrada por abuso conversationId=<id> funnelStep=<etapa> rule=<regra> streak=<n>` | Objeto JSON; log antes da transação | Uma linha fácil de filtrar no painel da Vercel e de conferir nos testes. O formato só usa o id, a etapa, a regra e o número, então nenhum conteúdo de mensagem entra. Um encerramento que falhou não é registrado como encerramento. |
| Evento para a F04 | Terceiro parâmetro opcional de `processMessage`: `options?: { onAbuseClosed?: (event: AbuseClosedEvent) => void \| Promise<void> }`. É chamado e aguardado uma vez, depois do log e antes de montar a resposta. Um erro do ouvinte é registrado com `console.error` (`Falha no ouvinte do encerramento por abuso conversationId=<id>`) e não muda a resposta | `@nestjs/event-emitter` (dependência nova); mudar o retorno de `processMessage` | Sem dependência nova e sem quebrar os chamadores e os mocks atuais, que usam dois argumentos. A F04 passa, no controller, um ouvinte que já conhece o IP da requisição. |
| Preparação para a F03 | O tipo `AbuseRule` é `"repetition" \| "no_text" \| "gibberish"`, e o encerramento é um método privado de `ConversationsService` que recebe a regra e a sequência final. A F02 não passa a sequência nem o limite ao agente | Já ler um campo `gibberish` do estado do agente | A F03 liga a análise ao mesmo encerramento sem duplicar a gravação, o log e o evento. Ler um campo que ninguém produz ainda seria código morto na F02. |
| Documentação | README ganha a subseção `### Proteção contra abuso` em "Decisões técnicas", além das linhas em "Funcionalidades", na tabela de variáveis, no caminho da requisição, na tabela de códigos, em "O funil" e em "Limitações"; o CHANGELOG ganha `## [Unreleased]` (Added e Changed); o `.env.example` ganha `ABUSE_BAD_STREAK=3` | Uma seção nova de primeiro nível | O README não tem uma "seção de proteção". Uma subseção em "Decisões técnicas" explica a regra ao lado das outras decisões de código, e a F04 acrescenta os strikes nela. |

### Baseline probes

| Item | Claim | Command | Observed (copied) | Verdict |
|------|-------|---------|-------------------|---------|
| API-SEQUENCIA-01 a 06 e 08, API-ENCERRAMENTO-01 a 06, API-LIMITE-01 a 04, API-FALHAS-01 a 03, API-ENCERRADA-01 a 04, SVC-EVENTO-01 a 03 (precondição) | O classificador da F01, já integrado em `main`, dá às mensagens dos roteiros a classificação que os itens supõem, e as regras da F02 aplicadas a ela levam à sequência e ao encerramento de cada `given` e `when` | `node -r ts-node/register/transpile-only probe-f02.js` | `REGISTRADO: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:repetition:ENCERRA(3)`; `SEM_TEXTO: 1:valid:0 2:valid:0 3:no_text:1 4:no_text:2 5:no_text:ENCERRA(3)`; `LOG: 1:valid:0 2:valid:0 3:valid:0 4:repetition:1 5:repetition:2 6:repetition:ENCERRA(3)`; `ZERA: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:valid:0 6:repetition:1 7:no_text:2 8:repetition:ENCERRA(3)`; `LIMITE_5: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:repetition:3 6:repetition:4 7:repetition:ENCERRA(5) \| etapa=collect_purchase_reason`; `SEM_TEXTO_ABAIXO: 1:valid:0 2:valid:0 3:no_text:1`; `FALHA_DEPOIS: 6ª mensagem -> repetition (sequência 2 + 1 = 3 >= 3)` | holds |
| API-ENCERRAMENTO-03 (precondição) | O "35" final da sequência mista ("35" repetido, "😀", "35") é classificado como repetição | `node -r ts-node/register/transpile-only probe-f02.js` | `MISTA ingenua: valid,valid,repetition,no_text,valid` e `MISTA F02:     valid,valid,repetition,no_text,repetition` | changed-by-feature (`previousLeadContent` em `src/conversations/abuse-closure.ts`, que pula mensagens `no_text` ao escolher a anterior de referência) |
| API-SEQUENCIA-07 (precondição) | Com o dublê sem extrair a idade nos dois primeiros "35" e extraindo no terceiro, o terceiro "35" é repetição e a etapa muda no turno | `node -r ts-node/register/transpile-only probe-f02.js` | `AVANCA: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:0 \| etapa=collect_purchase_reason` | holds |
| API-LEGITIMO-01 a 04 (precondição) | Nenhuma mensagem dos 4 roteiros do README é classificada como ruim | `node -r ts-node/register/transpile-only probe-f02.js` | `README_1: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 \| etapa=qualified`; `README_2: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 \| etapa=rejected`; `README_3: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 \| etapa=qualified`; `README_4: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 5:valid:0 \| etapa=qualified` | holds |
| API-ENCERRAMENTO-01, 03, 04 e 06, API-SEQUENCIA-06, API-LIMITE-02 a 04, API-FALHAS-02 e 03 | No turno que completa a sequência, o agente não é chamado | `node -r ts-node/register/transpile-only probe-f02.js` | `B1 5ª "35" do caso registrado: chamadas ao agente = 1` | changed-by-feature (decisão de encerrar antes do agente em `ConversationsService.processMessage`) |
| API-ENCERRAMENTO-01 e 06 | A rota de mensagens responde 200 | `npx jest --config ./test/jest-e2e.json -t "returns 201"` e `node -r ts-node/register/transpile-only probe-f02.js` | `√ returns 201 and response shape when body is valid (1766 ms)` e `B7 @HttpCode na rota POST de mensagens: ausente (Nest usa 201 em POST)` | changed-by-feature (`@HttpCode(HttpStatus.OK)` em `ConversationsController.createMessage`) |
| API-ENCERRADA-01 e 04 | Mensagem para conversa `abuse` responde 409, sem gravar a mensagem e sem chamar o agente | `node -r ts-node/register/transpile-only probe-f02.js` | `B2 status "abuse": resolveu; createMessage = 2; agente = 1` | changed-by-feature (a checagem de conversa encerrada em `processMessage` passa a incluir `abuse`) |
| API-ENCERRADA-01 e 04 (precondição) | O caminho de conversa encerrada que a F02 estende responde 409 com a mensagem, sem gravar e sem chamar o agente | `node -r ts-node/register/transpile-only probe-f02.js` | `B3 status "qualified": rejeitou 409 "Esta conversa já foi encerrada e não aceita novas mensagens."; createMessage = 0; agente = 0` | holds |
| API-ENCERRADA-02, 03 e 04 | A expiração por inatividade não altera uma conversa `abuse`, e o status é devolvido como está gravado | `node -r ts-node/register/transpile-only probe-f02.js` | `B4 status "abuse" inativo há 20 min: findOrCreate -> abuse; getStatus -> abuse; updates = 0` (controle: `B4 status "active" inativo há 20 min: findOrCreate -> expired; getStatus -> expired; updates = 2`) | holds |
| API-FALHAS-01 (precondição) | Uma rejeição do agente com `status` 429 chega ao cliente como 429 com a mensagem atual | `node -r ts-node/register/transpile-only probe-f02.js` | `B5 provedor 429: HTTP 429 "A cota gratuita do provedor de IA foi atingida no momento. Tente novamente em alguns minutos ou amanhã."` | holds |
| API-FALHAS-02 (precondição) | Um erro comum (falha do banco) no serviço chega ao cliente como 500 | `node -r ts-node/register/transpile-only probe-f02.js` | `B5 erro do banco: HTTP 500 "falha do banco"` | holds |
| API-ENCERRAMENTO-01 e 06 (precondição) | O guard deixa a requisição chegar ao serviço sem `DEMO_MODE` e com `DEMO_MODE=1` e limites altos | `node -r ts-node/register/transpile-only probe-f02.js` | `B6 sem DEMO_MODE: canActivate = true; contadores = 0` e `B6 DEMO_MODE=1, limites altos, 5ª mensagem: canActivate = true; contadores = 3` | holds |
| CLI-MIGRACAO-01 (precondição) | As 4 migrations atuais aplicam sem erro num PostgreSQL 16 vazio | `bash probe-f02-db.sh` | `16.16`; `4 migrations found in prisma/migrations`; `All migrations have been successfully applied.` | holds |
| CLI-MIGRACAO-01 | A migration desta spec aplica com `prisma migrate deploy` num banco com conversas existentes, cria o valor `abuse` e a coluna, e deixa as conversas existentes com sequência 0 | `bash probe-f02-db.sh` | `Applying migration 20261204000000_abuse_bad_streak`; `exit da migration da F02: 0`; `{active,expired,qualified,rejected,abuse}`; `badStreak\|integer\|NO\|0`; `5511900000901\|active\|collect_age\|0`; `5511900000902\|qualified\|qualified\|0`; `1` | changed-by-feature (migration `20261204000000_abuse_bad_streak`; a sonda aplicou o SQL da Section 6 numa cópia temporária de `prisma/`) |
| API-SEQUENCIA-08 (comportamento de biblioteca) | O `{ increment: 1 }` do Prisma Client instalado (5.22.0) é atômico no PostgreSQL | `bash probe-f02-db.sh` | `incrementos simultaneos: 20; valor final: 20`; `SQL do incremento: UPDATE "public"."usage_counters" SET "count" = ("public"."usage_counters"."count" + $1) WHERE ("public"."usage_counters"."key" = $2 AND 1=1) RETURNING "public"."usage_counters"."key", "public"."usage_counters"."count", "public"."usage_counters"."updatedAt"` | holds |
| As linhas de `probe-f02.js` acima, no Node 20 do CI | As mesmas afirmações no Node 20 que o `.github/workflows/ci.yml` usa | `node -r ts-node/register/transpile-only probe-f02.js` (com o Node 20 no PATH) | não executado | unprobed (só o Node 24.11.1 está instalado nesta máquina) |

Os scripts das sondas ficaram na raiz do repositório só enquanto rodaram e não fazem parte da entrega. A sonda de banco sobe um contêiner `postgres:16-alpine` descartável na porta 55439, lê a URL de uma variável própria (`F02_PROBE_DATABASE_URL`, numa cópia temporária do schema) para nunca tocar o `DATABASE_URL` do projeto e remove o contêiner e a cópia ao terminar.

**`probe-f02.js`**

```js
// probe-f02.js: sonda de base da F02. Roda sobre o código atual (antes da F02),
// sem banco, sem rede e sem provedor de IA.
// Rodar da raiz do repositório: node -r ts-node/register/transpile-only probe-f02.js
require("reflect-metadata");
const { classifyMessage } = require("./src/conversations/message-classifier");
const {
  ConversationsService,
  MSG_CONVERSATION_FINISHED,
} = require("./src/conversations/conversations.service");
const {
  ConversationsController,
} = require("./src/conversations/conversations.controller");
const { ConversationService } = require("./src/services/conversation.service");
const { SessionService } = require("./src/services/session.service");
const {
  MessageProtectionGuard,
} = require("./src/conversations/message-protection.guard");

// ---------- A. Classificação (F01) dos roteiros do contrato ----------
// "ingenua": anterior = mensagem do lead imediatamente anterior.
// "F02": anterior = última mensagem anterior do lead com letra ou número.
function classifyAll(messages, rule) {
  return messages.map((content, i) => {
    const before = messages.slice(0, i);
    const pool =
      rule === "F02"
        ? before.filter((m) => classifyMessage(m) !== "no_text")
        : before;
    const ref = pool.length ? pool[pool.length - 1] : null;
    return classifyMessage(content, ref);
  });
}

// Roteiro padrão do dublê do agente: (etapa recebida, mensagem) -> etapa devolvida.
const SCRIPT = {
  collect_name: {
    Renato: "collect_age",
    "Meu nome é Maria Silva": "collect_age",
  },
  collect_age: {
    35: "collect_purchase_reason",
    "Tenho 35 anos": "collect_purchase_reason",
    "Nasci em 15/03/1990": "collect_purchase_reason",
  },
  collect_purchase_reason: {
    "Quero sair do aluguel e ter minha casa própria": "qualified",
    "Só estou pesquisando preços": "rejected",
  },
};

// Regras da F02: ruim soma 1, válida zera, etapa que avançou zera; encerra antes
// do agente quando a mensagem é ruim e sequência + 1 alcança o limite.
function simulate(messages, { limit = 3, overrides = {} } = {}) {
  let step = "collect_name";
  let streak = 0;
  const out = [];
  const classes = classifyAll(messages, "F02");
  for (let i = 0; i < messages.length; i++) {
    const c = classes[i];
    if (c !== "valid" && streak + 1 >= limit) {
      out.push(`${i + 1}:${c}:ENCERRA(${streak + 1})`);
      return `${out.join(" ")} | etapa=${step}`;
    }
    const next =
      i in overrides ? overrides[i] : (SCRIPT[step] || {})[messages[i]] || step;
    streak = c === "valid" || next !== step ? 0 : streak + 1;
    step = next;
    out.push(`${i + 1}:${c}:${streak}`);
  }
  return `${out.join(" ")} | etapa=${step}`;
}

const ROTEIROS = {
  REGISTRADO: [["Renato", "35", "35", "35", "35"], {}],
  MISTA: [["Renato", "35", "35", "😀", "35"], {}],
  SEM_TEXTO: [["Renato", "35", "😀", "👍👍👍", "(*&%"], {}],
  LOG: [
    [
      "Renato",
      "35",
      "Ainda estou pensando",
      "Ainda estou pensando",
      "Ainda estou pensando",
      "Ainda estou pensando",
    ],
    {},
  ],
  ZERA: [
    [
      "Renato",
      "35",
      "35",
      "35",
      "Quero entender melhor antes",
      "Quero entender melhor antes",
      "😀",
      "Quero entender melhor antes",
    ],
    {},
  ],
  AVANCA: [
    ["Renato", "35", "35", "35"],
    { overrides: { 1: "collect_age", 2: "collect_age", 3: "collect_purchase_reason" } },
  ],
  LIMITE_5: [["Renato", "35", "35", "35", "35", "35", "35"], { limit: 5 }],
  SEM_TEXTO_ABAIXO: [["Renato", "35", "😀"], {}],
  README_1: [
    [
      "Oi",
      "Meu nome é Maria Silva",
      "Tenho 35 anos",
      "Quero sair do aluguel e ter minha casa própria",
    ],
    {},
  ],
  README_2: [
    ["Oi", "Meu nome é Maria Silva", "Tenho 35 anos", "Só estou pesquisando preços"],
    {},
  ],
  README_3: [
    [
      "Oi",
      "Meu nome é Maria Silva",
      "Nasci em 15/03/1990",
      "Quero sair do aluguel e ter minha casa própria",
    ],
    {},
  ],
  README_4: [
    [
      "Oi",
      "Meu nome é Maria Silva",
      "Por que precisa da minha idade?",
      "Tenho 35 anos",
      "Quero sair do aluguel e ter minha casa própria",
    ],
    {},
  ],
};

console.log("A. classificação e sequência (regras da F02 sobre a F01 atual)");
for (const [name, [msgs, opts]] of Object.entries(ROTEIROS)) {
  console.log(`  ${name}: ${simulate(msgs, opts)}`);
}
console.log(
  `  MISTA ingenua: ${classifyAll(ROTEIROS.MISTA[0], "ingenua").join(",")}`,
);
console.log(
  `  MISTA F02:     ${classifyAll(ROTEIROS.MISTA[0], "F02").join(",")}`,
);
// Falha do banco no encerramento: a 5ª "35" fica gravada e a sequência fica em 2;
// a 6ª "35" é comparada com a última mensagem do lead com texto.
const falha = ["Renato", "35", "35", "35", "35", "35"];
console.log(
  `  FALHA_DEPOIS: 6ª mensagem -> ${classifyAll(falha, "F02")[5]} (sequência 2 + 1 = 3 >= 3)`,
);

// ---------- B. Comportamento atual do serviço, do controller e do guard ----------
function fakeConversations(conversation, history) {
  const calls = { createMessage: 0, updateConversation: 0 };
  return {
    calls,
    findOrCreateConversation: async () => ({ ...conversation }),
    createMessage: async () => {
      calls.createMessage++;
      return {};
    },
    getMessages: async () =>
      history.map((content, i) => ({ id: String(i), role: "user", content })),
    updateConversation: async () => {
      calls.updateConversation++;
      return {};
    },
  };
}
function agentDouble() {
  const d = {
    calls: 0,
    processMessage: async (phone, messages, state) => {
      d.calls++;
      return { ...state, phoneNumber: phone, messages, response: "Resposta do agente." };
    },
  };
  return d;
}
const base = {
  id: "c1",
  phoneNumber: "5511900000101",
  status: "active",
  funnelStep: "collect_purchase_reason",
  name: "Renato",
  age: 35,
  purchaseReason: null,
  qualified: null,
  lastActivity: new Date(),
  finishedAt: null,
};

(async () => {
  console.log("B. código atual");
  {
    const conv = fakeConversations(base, ["Renato", "35", "35", "35", "35"]);
    const agent = agentDouble();
    await new ConversationsService(conv, agent).processMessage(base.phoneNumber, "35");
    console.log(`  B1 5ª "35" do caso registrado: chamadas ao agente = ${agent.calls}`);
  }
  {
    const conv = fakeConversations({ ...base, status: "abuse" }, ["35"]);
    const agent = agentDouble();
    let outcome = "resolveu";
    try {
      await new ConversationsService(conv, agent).processMessage(base.phoneNumber, "Oi de novo");
    } catch (e) {
      outcome = `rejeitou ${e.getStatus ? e.getStatus() : e.message}`;
    }
    console.log(
      `  B2 status "abuse": ${outcome}; createMessage = ${conv.calls.createMessage}; agente = ${agent.calls}`,
    );
  }
  {
    const conv = fakeConversations({ ...base, status: "qualified" }, ["35"]);
    const agent = agentDouble();
    let outcome = "resolveu";
    try {
      await new ConversationsService(conv, agent).processMessage(base.phoneNumber, "Oi de novo");
    } catch (e) {
      outcome = `rejeitou ${e.getStatus()} "${e.message}"`;
    }
    console.log(
      `  B3 status "qualified": ${outcome}; createMessage = ${conv.calls.createMessage}; agente = ${agent.calls}`,
    );
    console.log(`  B3 MSG_CONVERSATION_FINISHED = "${MSG_CONVERSATION_FINISHED}"`);
  }
  {
    delete process.env.SESSION_EXPIRY_MINUTES;
    for (const status of ["abuse", "active"]) {
      let updates = 0;
      const old = new Date(Date.now() - 20 * 60 * 1000);
      const prisma = {
        conversation: {
          findUnique: async () => ({ ...base, status, lastActivity: old }),
          update: async ({ data }) => {
            updates++;
            return { ...base, status: data.status, lastActivity: old };
          },
          create: async () => {
            throw new Error("não deveria criar");
          },
        },
      };
      const cs = new ConversationService(prisma, new SessionService());
      const found = await cs.findOrCreateConversation(base.phoneNumber);
      const st = await cs.getConversationStatus(base.phoneNumber);
      console.log(
        `  B4 status "${status}" inativo há 20 min: findOrCreate -> ${found.status}; getStatus -> ${st.status}; updates = ${updates}`,
      );
    }
  }
  {
    const provider = Object.assign(new Error("Rate limit reached"), { status: 429 });
    const ctrl1 = new ConversationsController({ processMessage: async () => { throw provider; } });
    const ctrl2 = new ConversationsController({
      processMessage: async () => { throw new Error("falha do banco"); },
    });
    for (const [name, ctrl] of [["provedor 429", ctrl1], ["erro do banco", ctrl2]]) {
      try {
        await ctrl.createMessage(base.phoneNumber, { content: "35" });
      } catch (e) {
        console.log(`  B5 ${name}: HTTP ${e.getStatus()} "${e.message}"`);
      }
    }
  }
  {
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ headers: {}, ip: "::ffff:127.0.0.1" }) }),
    };
    process.env.LLM_API_KEY = "sk-test-f02";
    process.env.PINECONE_API_KEY = "pcsk_test_f02";
    delete process.env.DEMO_MODE;
    let hits = 0;
    const usage = { hit: async () => { hits++; return 5; }, purgeOlderThanDays: async () => {} };
    const guard = new MessageProtectionGuard(usage);
    console.log(`  B6 sem DEMO_MODE: canActivate = ${await guard.canActivate(context)}; contadores = ${hits}`);
    process.env.DEMO_MODE = "1";
    process.env.RATE_LIMIT_IP_PER_MINUTE = "100";
    process.env.RATE_LIMIT_IP_PER_DAY = "1000";
    process.env.RATE_LIMIT_DAILY_TOTAL = "1000";
    hits = 0;
    console.log(`  B6 DEMO_MODE=1, limites altos, 5ª mensagem: canActivate = ${await guard.canActivate(context)}; contadores = ${hits}`);
  }
  {
    const code = Reflect.getMetadata("__httpCode__", ConversationsController.prototype.createMessage);
    console.log(`  B7 @HttpCode na rota POST de mensagens: ${code === undefined ? "ausente (Nest usa 201 em POST)" : code}`);
  }
})().catch((e) => {
  console.error("SONDA FALHOU", e);
  process.exit(1);
});
```

Saída completa da execução de 04/12/2026, no Node 24.11.1:

```
A. classificação e sequência (regras da F02 sobre a F01 atual)
  REGISTRADO: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:repetition:ENCERRA(3) | etapa=collect_purchase_reason
  MISTA: 1:valid:0 2:valid:0 3:repetition:1 4:no_text:2 5:repetition:ENCERRA(3) | etapa=collect_purchase_reason
  SEM_TEXTO: 1:valid:0 2:valid:0 3:no_text:1 4:no_text:2 5:no_text:ENCERRA(3) | etapa=collect_purchase_reason
  LOG: 1:valid:0 2:valid:0 3:valid:0 4:repetition:1 5:repetition:2 6:repetition:ENCERRA(3) | etapa=collect_purchase_reason
  ZERA: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:valid:0 6:repetition:1 7:no_text:2 8:repetition:ENCERRA(3) | etapa=collect_purchase_reason
  AVANCA: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:0 | etapa=collect_purchase_reason
  LIMITE_5: 1:valid:0 2:valid:0 3:repetition:1 4:repetition:2 5:repetition:3 6:repetition:4 7:repetition:ENCERRA(5) | etapa=collect_purchase_reason
  SEM_TEXTO_ABAIXO: 1:valid:0 2:valid:0 3:no_text:1 | etapa=collect_purchase_reason
  README_1: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 | etapa=qualified
  README_2: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 | etapa=rejected
  README_3: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 | etapa=qualified
  README_4: 1:valid:0 2:valid:0 3:valid:0 4:valid:0 5:valid:0 | etapa=qualified
  MISTA ingenua: valid,valid,repetition,no_text,valid
  MISTA F02:     valid,valid,repetition,no_text,repetition
  FALHA_DEPOIS: 6ª mensagem -> repetition (sequência 2 + 1 = 3 >= 3)
B. código atual
  B1 5ª "35" do caso registrado: chamadas ao agente = 1
  B2 status "abuse": resolveu; createMessage = 2; agente = 1
  B3 status "qualified": rejeitou 409 "Esta conversa já foi encerrada e não aceita novas mensagens."; createMessage = 0; agente = 0
  B3 MSG_CONVERSATION_FINISHED = "Esta conversa já foi encerrada e não aceita novas mensagens."
  B4 status "abuse" inativo há 20 min: findOrCreate -> abuse; getStatus -> abuse; updates = 0
  B4 status "active" inativo há 20 min: findOrCreate -> expired; getStatus -> expired; updates = 2
  B5 provedor 429: HTTP 429 "A cota gratuita do provedor de IA foi atingida no momento. Tente novamente em alguns minutos ou amanhã."
  B5 erro do banco: HTTP 500 "falha do banco"
  B6 sem DEMO_MODE: canActivate = true; contadores = 0
  B6 DEMO_MODE=1, limites altos, 5ª mensagem: canActivate = true; contadores = 3
  B7 @HttpCode na rota POST de mensagens: ausente (Nest usa 201 em POST)
```

Saída da sonda do código HTTP (`npx jest --config ./test/jest-e2e.json -t "returns 201"`), no mesmo dia:

```
PASS test/app.e2e-spec.ts (12.771 s)
  App (e2e)
    GET /health
      ○ skipped returns 200 and health shape
    POST /conversations/:phoneNumber/messages
      √ returns 201 and response shape when body is valid (1766 ms)
      ○ skipped returns 400 when body is invalid (missing content)
      ○ skipped returns 400 when content is not a string
      ○ skipped returns 409 with the message when the conversation is finished
    GET /conversations/:phoneNumber/status
      ○ skipped returns 200 and status shape

Test Suites: 1 passed, 1 total
Tests:       5 skipped, 1 passed, 6 total
```

**`probe-f02-db.sh`**

```bash
#!/usr/bin/env bash
# probe-f02-db.sh: sonda de base da F02 com um PostgreSQL 16 descartável (Docker).
# Não usa o DATABASE_URL do projeto: a cópia do schema lê F02_PROBE_DATABASE_URL.
# Rodar da raiz do repositório: bash probe-f02-db.sh
set -euo pipefail
NAME=f02-probe-pg
PORT=55439
URL="postgresql://user:password@localhost:${PORT}/probe"

docker run -d --rm --name "$NAME" -e POSTGRES_USER=user -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=probe -p "${PORT}:5432" postgres:16-alpine >/dev/null
cleanup() {
  docker stop "$NAME" >/dev/null 2>&1 || true
  rm -rf .probe-f02
}
trap cleanup EXIT
for _ in $(seq 1 300); do
  if docker exec "$NAME" pg_isready -h 127.0.0.1 -U user -d probe >/dev/null 2>&1; then break; fi
done
q() { docker exec -i "$NAME" psql -v ON_ERROR_STOP=1 -U user -d probe -At "$@"; }
q -c "SHOW server_version"

mkdir -p .probe-f02/prisma
cp -r prisma/migrations .probe-f02/prisma/migrations
sed 's/env("DATABASE_URL")/env("F02_PROBE_DATABASE_URL")/' prisma/schema.prisma \
  > .probe-f02/prisma/schema.prisma
export F02_PROBE_DATABASE_URL="$URL"

echo "== 1. migrations atuais num banco vazio"
npx prisma migrate deploy --schema .probe-f02/prisma/schema.prisma

echo "== 2. conversas existentes antes da F02"
q <<'SQL'
INSERT INTO "conversations" ("id", "phoneNumber", "status", "funnelStep", "name")
VALUES ('c-901', '5511900000901', 'active', 'collect_age', 'Ana');
INSERT INTO "conversations" ("id", "phoneNumber", "status", "funnelStep", "name", "age",
  "purchaseReason", "qualified", "finishedAt")
VALUES ('c-902', '5511900000902', 'qualified', 'qualified', 'Bruno', 40, 'Vou me casar', true, NOW());
INSERT INTO "messages" ("id", "conversationId", "role", "content")
VALUES ('m-901', 'c-901', 'user', 'Ana');
SQL

echo "== 3. migration proposta da F02 (prisma migrate deploy)"
mkdir -p .probe-f02/prisma/migrations/20261204000000_abuse_bad_streak
cat > .probe-f02/prisma/migrations/20261204000000_abuse_bad_streak/migration.sql <<'SQL'
-- AlterEnum
ALTER TYPE "Status" ADD VALUE 'abuse';

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN "badStreak" INTEGER NOT NULL DEFAULT 0;
SQL
npx prisma migrate deploy --schema .probe-f02/prisma/schema.prisma
echo "exit da migration da F02: $?"

echo "== 4. estado depois da migration"
q -c 'SELECT enum_range(NULL::"Status")'
q -c "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'conversations' AND column_name = 'badStreak'"
q -c 'SELECT "phoneNumber", status, "funnelStep", "badStreak" FROM "conversations" ORDER BY "phoneNumber"'
q -c 'SELECT count(*) FROM "messages"'

echo "== 5. incremento do Prisma Client instalado"
node probe-f02-increment.js "$URL"
```

**`probe-f02-increment.js`**

```js
// probe-f02-increment.js: confere se o incremento do Prisma Client instalado
// ({ increment: 1 }) é atômico no PostgreSQL. Recebe a URL do banco descartável.
// Rodado por probe-f02-db.sh: node probe-f02-increment.js <url>
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient({
  datasources: { db: { url: process.argv[2] } },
  log: [{ emit: "event", level: "query" }],
});
let updateSql = "";
prisma.$on("query", (e) => {
  if (!updateSql && /^UPDATE/.test(e.query)) updateSql = e.query;
});

(async () => {
  await prisma.usageCounter.create({ data: { key: "f02-probe", count: 0 } });
  await Promise.all(
    Array.from({ length: 20 }, () =>
      prisma.usageCounter.update({
        where: { key: "f02-probe" },
        data: { count: { increment: 1 } },
      }),
    ),
  );
  const row = await prisma.usageCounter.findUnique({
    where: { key: "f02-probe" },
  });
  console.log(`incrementos simultaneos: 20; valor final: ${row.count}`);
  console.log(`SQL do incremento: ${updateSql}`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error("SONDA FALHOU", e);
  await prisma.$disconnect();
  process.exit(1);
});
```

Saída completa de `bash probe-f02-db.sh`, em 04/12/2026 (Docker 29.7.2, PostgreSQL 16.16, Prisma 5.22.0):

```
16.16
== 1. migrations atuais num banco vazio
Environment variables loaded from .env
Prisma schema loaded from .probe-f02\prisma\schema.prisma
Datasource "db": PostgreSQL database "probe", schema "public" at "localhost:55439"

4 migrations found in prisma/migrations

Applying migration `20260129000000_init`
Applying migration `20261028000000_usage_counters`
Applying migration `20261127230000_rename_purchase_reason`
Applying migration `20261128000000_collect_age`

The following migration(s) have been applied:

migrations/
  └─ 20260129000000_init/
    └─ migration.sql
  └─ 20261028000000_usage_counters/
    └─ migration.sql
  └─ 20261127230000_rename_purchase_reason/
    └─ migration.sql
  └─ 20261128000000_collect_age/
    └─ migration.sql
      
All migrations have been successfully applied.
== 2. conversas existentes antes da F02
INSERT 0 1
INSERT 0 1
INSERT 0 1
== 3. migration proposta da F02 (prisma migrate deploy)
Environment variables loaded from .env
Prisma schema loaded from .probe-f02\prisma\schema.prisma
Datasource "db": PostgreSQL database "probe", schema "public" at "localhost:55439"

5 migrations found in prisma/migrations

Applying migration `20261204000000_abuse_bad_streak`

The following migration(s) have been applied:

migrations/
  └─ 20261204000000_abuse_bad_streak/
    └─ migration.sql
      
All migrations have been successfully applied.
┌─────────────────────────────────────────────────────────┐
│  Update available 5.22.0 -> 8.0.0-rc.40                 │
│                                                         │
│  This is a major update - please follow the guide at    │
│  https://pris.ly/d/major-version-upgrade                │
│                                                         │
│  Run the following to update                            │
│    npm i --save-dev prisma@latest                       │
│    npm i @prisma/client@latest                          │
└─────────────────────────────────────────────────────────┘
exit da migration da F02: 0
== 4. estado depois da migration
{active,expired,qualified,rejected,abuse}
badStreak|integer|NO|0
5511900000901|active|collect_age|0
5511900000902|qualified|qualified|0
1
== 5. incremento do Prisma Client instalado
incrementos simultaneos: 20; valor final: 20
SQL do incremento: UPDATE "public"."usage_counters" SET "count" = ("public"."usage_counters"."count" + $1) WHERE ("public"."usage_counters"."key" = $2 AND 1=1) RETURNING "public"."usage_counters"."key", "public"."usage_counters"."count", "public"."usage_counters"."updatedAt"
```

### Assumptions

Decisões tomadas pela política de aceite automático (modo batch), para o dono revisar:

- **Escopo inteiro.** O PRD não divide a F02 em Core e Full, então a spec cobre a funcionalidade inteira (regra "PRD has no Core Scope / Full Scope blocks").
- **Quality gates.** Os 5 gates do CI entraram no contrato sem consulta, rodados como o CI roda (inclusive `npm run lint` com `--fix`); o projeto não tem script que reúna todos (linha "Quality gates clarification — detected gates").
- **Superfícies do contrato.** `Service` (consumidores F04 e F03), `HTTP API`, `CLI` (para a migration) e uma superfície nova, `Documentation`, para o critério de README e CHANGELOG, que se verifica lendo arquivos (linha "Contract surface set ambiguous").
- **Mensagem anterior de referência que pula `no_text`.** É a única leitura de "mensagem anterior do lead" com a qual a sequência mista do PRD encerra na 3ª mensagem (ver Baseline probes). Ela diverge da suposição da spec da F01 (a penúltima mensagem do lead, qualquer que seja) e estica um pouco o texto do PRD da F01 (linha "Technical decisions with a clear recommendation from spec-writer").
- **HTTP 200 em todo turno processado.** Hoje a rota responde 201; o PRD pede 200 para o encerramento "no formato atual". Muda o teste e2e que espera 201 (linha "Technical decisions with a clear recommendation from spec-writer").
- **Despedida com linha em branco.** Os dois parágrafos do PRD unidos por `"\n\n"` (linha "Partial PRD specifications").
- **Leitura estrita de `ABUSE_BAD_STREAK`.** Só inteiro decimal maior ou igual a 1, lido a cada mensagem; `"2.5"` vale 3, diferente do `parseInt` dos limites atuais (linha "Partial PRD specifications").
- **Nome e tipo do contador.** Coluna `badStreak INTEGER NOT NULL DEFAULT 0`, no estilo camelCase das colunas atuais, e migration `20261204000000_abuse_bad_streak` (linha "Partial PRD specifications").
- **Etapa que avançou.** Etapa devolvida pelo agente diferente da etapa lida no início do turno (linha "Partial PRD specifications").
- **Sequência final gravada no encerramento.** O encerramento grava `badStreak` com o valor que alcançou o limite (3 no padrão) (linha "Partial PRD specifications").
- **Transação condicionada a `status = active`.** A requisição que perde a corrida de dois encerramentos simultâneos recebe 409 e não grava nada (linha "Technical decisions with a clear recommendation from spec-writer").
- **Sequência acima do limite por concorrência.** Duas mensagens ruins simultâneas abaixo do limite (por exemplo, com sequência 1 e limite 3) leem a mesma sequência, chamam o agente e somam 2, deixando a sequência em 3 sem encerrar; a próxima mensagem ruim encerra. O PRD só exige que nenhuma mensagem ruim se perca (linha "Partial PRD specifications").
- **Formato do log.** `Conversa encerrada por abuso conversationId=<id> funnelStep=<etapa> rule=<regra> streak=<n>`, escrito só depois da transação confirmada (linha "Partial PRD specifications").
- **Evento para a F04.** Ouvinte opcional `onAbuseClosed` em `processMessage`; um erro dele vira `console.error` com o id da conversa e não muda a resposta (linha "Technical decisions with a clear recommendation from spec-writer").
- **Seção de proteção do README.** O README não tem uma; a F02 cria `### Proteção contra abuso` em "Decisões técnicas" (linha "Partial PRD specifications").
- **CHANGELOG e `.env.example`.** O CHANGELOG não tem `[Unreleased]`; a F02 cria a seção com Added (encerramento por abuso) e Changed (rota de mensagens responde 200). O `.env.example` ganha `ABUSE_BAD_STREAK=3`; o `docker-compose.yml` não muda (linha "Partial PRD specifications").
- **Estado dos itens do contrato.** O projeto não tem seed de teste nem fábricas (os testes mockam o Prisma), e a F01 não declarou convenção. Os itens criam as conversas pela própria rota, com o dublê do agente; só o item da migration declara um banco preparado, e o `given` que pede um `lastActivity` antigo é alcançado com uma atualização direta da linha (linha "No codebase patterns found").
- **Banco real só na verificação do contrato.** Os itens do contrato usam um PostgreSQL 16 real (o serviço `postgres` do `docker-compose.yml` serve). Os testes do projeto continuam sem banco, com o Prisma mockado, porque o CI não tem PostgreSQL (linha "Technical decisions with a clear recommendation from spec-writer").

Outras suposições:
- O dublê do agente segue a convenção de mocks do projeto: `overrideProvider` do Nest, como em `test/app.e2e-spec.ts`.
- Nenhuma sonda mede um limite de tempo ou de recurso, então não há margem abaixo de 20% a registrar.
- As sondas rodaram no Node 24.11.1 local; o CI usa Node 20, e as mesmas sondas não rodaram nele. As entradas dos roteiros são ASCII e três emojis comuns, que a tabela Unicode de qualquer Node atual classifica igual.
- O Prisma instalado é o 5.22.0 (o `package.json` pede `^5.9.1`). A transação interativa (`$transaction(async (tx) => ...)`) existe nessa versão.
- `ALTER TYPE ... ADD VALUE` funciona dentro da transação da migration a partir do PostgreSQL 12. A demo usa a Neon (PostgreSQL 16 ou mais novo) e o Compose usa `postgres:16-alpine`. A migration precisa ser aplicada na Neon antes do merge, como manda o passo 2 do deploy no README.
- Até a F05, a interface de teste mostra o status `abuse` sem tradução e deixa o campo habilitado; o envio seguinte recebe o 409.
- Os nomes dos testes ficam em inglês e os comentários do código em português, como no resto do projeto.

## 4. Component Overview

**Backend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `src/conversations/abuse-closure.ts` | New | Regras puras do encerramento por abuso | Exportar `DEFAULT_ABUSE_BAD_STREAK`, `ABUSE_FAREWELL_MESSAGE`, `getAbuseBadStreakLimit`, `previousLeadContent`, `abuseClosureLogLine` e os tipos `AbuseRule` e `AbuseClosedEvent`; nenhuma dependência de Nest ou Prisma além dos tipos gerados |
| `src/conversations/conversations.service.ts` | Modified | Orquestração do turno | Tratar `abuse` como conversa encerrada (409); depois de gravar a mensagem do lead e carregar o histórico, escolher a anterior de referência e classificar; encerrar antes do agente quando a mensagem é ruim e a sequência alcança o limite; senão chamar o agente e gravar a sequência (`{ increment: 1 }` ou `0`); no encerramento, escrever o log, chamar o ouvinte `onAbuseClosed` e devolver a despedida |
| `src/services/conversation.service.ts` | Modified | Persistência das conversas | Novo `closeForAbuse(conversationId, streak, finishedAt): Promise<boolean>` com a transação condicionada a `status = active`; `updateConversation` aceita `badStreak` como número ou `{ increment: number }` |
| `src/conversations/conversations.controller.ts` | Modified | Rota de mensagens | `@HttpCode(HttpStatus.OK)` em `createMessage`; o tratamento de erros não muda |

Estrutura de `abuse-closure.ts`:
- `DEFAULT_ABUSE_BAD_STREAK = 3`.
- `ABUSE_FAREWELL_MESSAGE`: `"Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!"`.
- `getAbuseBadStreakLimit()`: lê `process.env.ABUSE_BAD_STREAK` a cada chamada, aplica `trim()`, aceita só `/^\d+$/` com valor maior ou igual a 1 e devolve o padrão nos demais casos.
- `previousLeadContent(messages, currentMessageId)`: recebe o histórico em ordem (`id`, `role`, `content`) e o id da mensagem recém-gravada; localiza a mensagem atual (sem o id no histórico, usa a última mensagem `user`) e devolve o conteúdo da última mensagem `user` anterior a ela que não seja `no_text` para `classifyMessage`, ou `null`.
- `abuseClosureLogLine(event)`: devolve `Conversa encerrada por abuso conversationId=${event.conversationId} funnelStep=${event.funnelStep} rule=${event.rule} streak=${event.streak}`.
- Comentários em português explicando por que mensagens `no_text` não servem de referência e por que o log não leva conteúdo.

Fluxo de `processMessage(phoneNumber, content, options?)` depois da F02:
1. `findOrCreateConversation`; `expired` → 410; `qualified`, `rejected` ou `abuse` → 409 com `MSG_CONVERSATION_FINISHED`.
2. `createMessage(conversation.id, "user", content)` (guarda o id devolvido) e `getMessages(conversation.id)`.
3. `classification = classifyMessage(content, previousLeadContent(messages, userMessage.id))`; `streak = conversation.badStreak + 1` quando a mensagem é ruim.
4. Mensagem ruim e `streak >= getAbuseBadStreakLimit()`: método privado de encerramento com a regra (`classification`) e `streak`: `finishedAt = new Date()`, `closeForAbuse`; `false` → 409; `true` → `console.warn(abuseClosureLogLine(evento))`, ouvinte `onAbuseClosed` (erro vira `console.error`) e resposta com a despedida. O agente não é chamado.
5. Senão, `langGraphAgent.processMessage` como hoje; `badStreak` entra no `updateData`: `0` se a mensagem é válida ou se `agentState.funnelStep !== conversation.funnelStep`, senão `{ increment: 1 }`; o resto do fluxo não muda.

**Database:**

| Migration File | Tables Affected | Operation | Notes |
|----------------|-----------------|-----------|-------|
| `prisma/migrations/20261204000000_abuse_bad_streak/migration.sql` | `conversations` (e o tipo `Status`) | ALTER TYPE, ALTER TABLE ADD COLUMN | Aditiva: acrescenta `abuse` ao enum e `badStreak` com padrão 0; nenhuma coluna existente muda |
| `prisma/schema.prisma` | `Conversation`, enum `Status` | Modified | `abuse` no enum `Status`; `badStreak Int @default(0)` no modelo `Conversation` |

**Documentação e configuração:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `README.md` | Modified | Documentação do portfólio | Subseção `### Proteção contra abuso` em "Decisões técnicas" (o que conta como mensagem ruim, sequência por etapa que zera com mensagem válida ou etapa que avança, limite `ABUSE_BAD_STREAK`, encerramento sem LLM, despedida fixa, 409 depois, log sem conteúdo, vale com ou sem `DEMO_MODE`, e o caso registrado: 4 chamadas de chat na fase de abuso em vez de 16); bullet em "Funcionalidades > Conversa" e "encerradas por abuso" no bullet das conversas que não aceitam mensagens; linha `ABUSE_BAD_STREAK` na tabela de variáveis (padrão 3); caminho da requisição em "Arquitetura" com a classificação, o encerramento por abuso e o 409 para `abuse`; tabela de códigos com `abuse` no 409; "O funil" e "Limitações" com o status `abuse` |
| `CHANGELOG.md` | Modified | Histórico de versões | Seção `## [Unreleased]` acima de `## [1.1.0]`, com Added (encerramento por abuso, status `abuse`, coluna `badStreak`, `ABUSE_BAD_STREAK`, log) e Changed (rota de mensagens responde 200) |
| `.env.example` | Modified | Exemplo de configuração | `ABUSE_BAD_STREAK=3`, com um comentário de uma linha |

**Frontend:** nenhum arquivo muda (a interface do status `abuse` é da F05).

## 5. API Contracts

**Endpoint: Enviar mensagem do lead** (modificado)
- **Method:** POST
- **Path:** `/conversations/:phoneNumber/messages`
- **Authentication:** nenhuma; o `MessageProtectionGuard` continua exigindo as chaves dos provedores e, com `DEMO_MODE=1`, aplicando os limites de uso, sem mudança
- **O que muda:** responde 200 (antes 201) em todo turno processado; encerra a conversa por abuso; responde 409 também para conversa `abuse`

**Request:**

| Field | Type | Required | Validation | Description |
|-------|------|----------|------------|-------------|
| `content` | `string` | Yes | não vazio, até 500 caracteres (`CreateMessageDto`, sem mudança) | Mensagem do lead |

**Request Example:**
```json
{ "content": "35" }
```

**Response (Success - 200):**

| Field | Type | Description |
|-------|------|-------------|
| `type` | `string` | Sempre `"text"` |
| `content` | `string` | Resposta do agente ou, no encerramento, a despedida fixa |
| `conversation.phoneNumber` | `string` | Telefone da conversa |
| `conversation.status` | `string` | `active`, `qualified`, `rejected` ou `abuse` |
| `conversation.funnelStep` | `string` | Etapa do funil; no encerramento, a etapa em que a conversa estava |
| `conversation.variables.name` | `string` | Nome coletado (ausente se não coletado) |
| `conversation.variables.age` | `integer` | Idade coletada (ausente se não coletada) |
| `conversation.variables.purchaseReason` | `string` | Motivo coletado (ausente se não coletado) |

**Response Example (turno abaixo do limite):**
```json
{
  "type": "text",
  "content": "Pode me contar o principal motivo para comprar um imóvel agora?",
  "conversation": {
    "phoneNumber": "5511900000131",
    "status": "active",
    "funnelStep": "collect_purchase_reason",
    "variables": { "name": "Renato", "age": 35 }
  }
}
```

**Response Example (encerramento por abuso):**
```json
{
  "type": "text",
  "content": "Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!",
  "conversation": {
    "phoneNumber": "5511900000131",
    "status": "abuse",
    "funnelStep": "collect_purchase_reason",
    "variables": { "name": "Renato", "age": 35 }
  }
}
```

**Error Codes:**

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `Bad Request` | 400 | Body inválido ou mensagem com mais de 500 caracteres (sem mudança) |
| `Conflict` | 409 | Conversa `qualified`, `rejected` ou `abuse`, com `message` "Esta conversa já foi encerrada e não aceita novas mensagens."; a mensagem não é gravada e o agente não é chamado. Também na requisição que perde a corrida de dois encerramentos simultâneos |
| `Gone` | 410 | Conversa expirada por inatividade (sem mudança; uma conversa `abuse` nunca expira) |
| `Too Many Requests` | 429 | Cota do provedor de IA ou, com `DEMO_MODE=1`, limite por IP (sem mudança). Num turno abaixo do limite, a sequência não é gravada |
| `Internal Server Error` | 500 | Falha interna, inclusive na transação do encerramento: o agente não é chamado, a mensagem do lead fica gravada e a sequência não muda |
| `Service Unavailable` | 503 | Chave de provedor ausente ou inválida ou, com `DEMO_MODE=1`, limite diário global (sem mudança) |

**Endpoint: Status da conversa** (comportamento)
- **Method:** GET
- **Path:** `/conversations/:phoneNumber/status`
- **Authentication:** nenhuma
- **O que muda:** `status` pode valer `abuse`; a checagem de inatividade só expira conversas `active`, então uma conversa `abuse` continua `abuse`. Sem mudança de código.

**Response Example (200):**
```json
{
  "phoneNumber": "5511900000131",
  "status": "abuse",
  "funnelStep": "collect_purchase_reason",
  "variables": { "name": "Renato", "age": 35 }
}
```

**Interface programática para a F03 e a F04:**

| Export | Módulo | Assinatura | Comportamento |
|--------|--------|-----------|---------------|
| `AbuseRule` | `src/conversations/abuse-closure.ts` | tipo `"repetition" \| "no_text" \| "gibberish"` | Regra que disparou o encerramento (`gibberish` só é produzida pela F03) |
| `AbuseClosedEvent` | `src/conversations/abuse-closure.ts` | `{ conversationId: string; finishedAt: Date; funnelStep: FunnelStep; rule: AbuseRule; streak: number }` | Evento de encerramento; `finishedAt` é o mesmo instante gravado em `finishedAt` e `lastActivity` |
| `DEFAULT_ABUSE_BAD_STREAK` | `src/conversations/abuse-closure.ts` | `3` | Limite padrão |
| `getAbuseBadStreakLimit` | `src/conversations/abuse-closure.ts` | `() => number` | Limite configurado em `ABUSE_BAD_STREAK`, ou 3 |
| `ABUSE_FAREWELL_MESSAGE` | `src/conversations/abuse-closure.ts` | `string` | Despedida fixa |
| `previousLeadContent` | `src/conversations/abuse-closure.ts` | `(messages: Array<{ id: string; role: string; content: string }>, currentMessageId: string \| undefined) => string \| null` | Mensagem anterior de referência para `classifyMessage` |
| `abuseClosureLogLine` | `src/conversations/abuse-closure.ts` | `(event: AbuseClosedEvent) => string` | Linha do `console.warn` do encerramento |
| `ProcessMessageOptions` | `src/conversations/conversations.service.ts` | `{ onAbuseClosed?: (event: AbuseClosedEvent) => void \| Promise<void> }` | Ouvinte do encerramento (usado pela F04) |
| `ConversationsService.processMessage` | `src/conversations/conversations.service.ts` | `(phoneNumber: string, content: string, options?: ProcessMessageOptions) => Promise<MessageResponse>` | Turno completo; chama `onAbuseClosed` uma vez por encerramento, depois da transação confirmada |
| `ConversationService.closeForAbuse` | `src/services/conversation.service.ts` | `(conversationId: string, streak: number, finishedAt: Date) => Promise<boolean>` | Transação do encerramento; `false` quando a conversa já não estava ativa |

## 6. Data Model

**Table: `conversations`** (colunas novas)

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `badStreak` | `integer` | No | `0` | Mensagens ruins seguidas do lead na etapa atual; no encerramento, o valor que alcançou o limite |

**Enum: `Status`**

| Valor | Novo | Significado |
|-------|------|-------------|
| `active` | Não | Conversa em andamento |
| `expired` | Não | Expirada por inatividade |
| `qualified` | Não | Lead qualificado, conversa encerrada |
| `rejected` | Não | Lead não qualificado, conversa encerrada |
| `abuse` | Sim | Conversa encerrada por mensagens ruins seguidas |

**Indexes:** nenhum novo. A sequência é lida e gravada pela chave primária da conversa.

**Constraints:**

| Constraint | Type | Definition | Purpose |
|------------|------|------------|---------|
| `badStreak` não nulo | NOT NULL + DEFAULT | `"badStreak" INTEGER NOT NULL DEFAULT 0` | Conversas existentes e novas começam com sequência 0 |

**Prisma schema (trechos):**
- `enum Status { active expired qualified rejected abuse }`
- `model Conversation { ... badStreak Int @default(0) ... }`

**Migration (`prisma/migrations/20261204000000_abuse_bad_streak/migration.sql`):**
```sql
-- AlterEnum
ALTER TYPE "Status" ADD VALUE 'abuse';

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN "badStreak" INTEGER NOT NULL DEFAULT 0;
```

**Escritas por turno:**

| Situação | Escrita em `conversations` | Escrita em `messages` |
|----------|----------------------------|-----------------------|
| Mensagem válida ou etapa que mudou | `update` do turno com `badStreak = 0` | mensagem do lead (antes) e resposta do agente (depois) |
| Mensagem ruim abaixo do limite | `update` do turno com `badStreak = badStreak + 1` | mensagem do lead e resposta do agente |
| Mensagem ruim que alcança o limite | transação: `updateMany` (`where id, status = active`) com `status = abuse`, `badStreak = sequência final`, `finishedAt = lastActivity = agora` | mensagem do lead (antes) e, na mesma transação, a despedida (`role = assistant`) |
| Erro do agente ou do provedor | nenhuma | só a mensagem do lead |
| Falha da transação do encerramento | nenhuma | só a mensagem do lead |

**Cross-Database Notes:** o projeto só usa PostgreSQL. `ALTER TYPE ... ADD VALUE` dentro da transação da migration exige PostgreSQL 12 ou mais novo, e o novo valor não é usado na mesma migration.

## 7. Testing Strategy

Os testes do projeto continuam sem banco, sem rede e sem provedor de IA: o CI não tem PostgreSQL, e o padrão atual mocka `ConversationService`, `LangGraphAgentService` e o Prisma. A verificação contra um banco real fica com o contrato.

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `src/conversations/abuse-closure.spec.ts` | Unit | `src/conversations/abuse-closure.ts` | 100% de linhas e ramos |
| `src/conversations/conversations.service.spec.ts` | Unit | `ConversationsService.processMessage` | Todos os ramos novos (o limiar global do `jest.config.js` é 85%) |
| `src/services/conversation.service.spec.ts` | Unit | `closeForAbuse`, `updateConversation`, expiração | Ramos novos |
| `src/conversations/conversations.controller.spec.ts` | Unit | Código HTTP da rota | Metadado `@HttpCode` |
| `src/core/prisma/prisma-migrations.spec.ts` | Unit | Migration e schema | Conteúdo da migration nova |
| `test/app.e2e-spec.ts` | E2E (Supertest, serviços mockados) | Rota de mensagens | Código 200 e forma da resposta |

**`src/conversations/abuse-closure.spec.ts`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `uses 3 when ABUSE_BAD_STREAK is unset` | Variável ausente | `getAbuseBadStreakLimit()` é 3 |
| `reads a valid ABUSE_BAD_STREAK` | `it.each`: `"5"`, `" 4 "`, `"1"` | 5, 4 e 1 |
| `falls back to 3 for invalid values` | `it.each`: `"abc"`, `"0"`, `"-2"`, `"2.5"`, `""` | 3 em todos |
| `skips no_text messages when choosing the previous message` | Histórico `user "35"`, `assistant`, `user "😀"`, `user "35"` (atual) | devolve `"35"` |
| `ignores assistant messages and the current message` | Histórico com respostas do assistente entre as mensagens do lead | devolve a mensagem do lead anterior à atual |
| `returns null when there is no previous lead message with text` | Primeira mensagem; histórico só com `"😀"` antes da atual | `null` |
| `uses the last user message as current when the id is unknown` | `currentMessageId` `undefined` | devolve a mensagem do lead anterior à última |
| `formats the closure log line without message content` | Evento com id, etapa, regra e sequência | string exata do formato da Section 3 |
| `keeps the farewell text from the PRD` | Constante | igual ao texto da Section 4, com `"\n\n"` entre os parágrafos |

**`src/conversations/conversations.service.spec.ts`** (os mocks atuais passam a ter `badStreak: 0` na conversa e `createMessage` devolvendo um `id`):

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `closes the registered case on the 5th message without calling the agent` | Conversa em `collect_purchase_reason`, `badStreak` 2, histórico "Renato", "35", "35", "35", "35" | `closeForAbuse` chamado com `(id, 3, Date)`; `langGraphAgent.processMessage` não chamado; resposta com a despedida, `status: "abuse"`, a etapa e as variáveis |
| `closes the mixed sequence on the third bad message` | Histórico "Renato", "35", "35", "😀", "35", `badStreak` 2 | encerra com a regra `repetition` |
| `closes after three no_text messages` | "😀", "👍👍👍", "(*&%" | encerra com a regra `no_text` |
| `increments the streak for a bad message below the limit` | `badStreak` 0, repetição | agente chamado uma vez; `updateConversation` recebe `badStreak: { increment: 1 }` |
| `resets the streak for a valid message` | `badStreak` 2, mensagem válida | `updateConversation` recebe `badStreak: 0` |
| `resets the streak when the funnel step changes` | `badStreak` 1, repetição, agente devolve outra etapa | `updateConversation` recebe `badStreak: 0` |
| `rejects an abuse conversation with 409 without saving the message` | Conversa `abuse` (entra no `it.each` atual de `qualified` e `rejected`) | 409 com `MSG_CONVERSATION_FINISHED`; `createMessage` e agente não chamados |
| `honors ABUSE_BAD_STREAK` | `it.each`: `"5"` com `badStreak` 2 (não encerra) e 4 (encerra); `"abc"` e `"0"` com `badStreak` 2 (encerram) | encerramento conforme o limite |
| `does not save the streak when the provider fails` | Agente rejeita com `{ status: 429 }` | erro propagado; `updateConversation` não chamado |
| `propagates a database failure on closure without calling the agent` | `closeForAbuse` rejeita | erro propagado; agente não chamado; nenhum `console.warn` do encerramento |
| `answers 409 when the conversation was closed concurrently` | `closeForAbuse` devolve `false` | 409 com `MSG_CONVERSATION_FINISHED`; ouvinte não chamado |
| `logs one warning without message content` | Encerramento com "Ainda estou pensando" | um `console.warn` com a linha exata; nenhuma linha contém o conteúdo |
| `notifies the abuse listener once` | Ouvinte `jest.fn()` | chamado uma vez com `conversationId`, `finishedAt` (o mesmo passado a `closeForAbuse`), etapa, regra e sequência |
| `does not notify the listener below the limit` | Repetição com `badStreak` 0 | ouvinte não chamado |
| `keeps the closure when the listener throws` | Ouvinte rejeita | resposta com a despedida; `console.error` com o id da conversa |
| `does not close the README scenarios` | `it.each` com os 4 roteiros (motivo forte, motivo vago, data de nascimento, pergunta sobre a idade), turno a turno | nenhum `closeForAbuse`; `badStreak: 0` em todo turno |

**`src/services/conversation.service.spec.ts`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `closes for abuse in a single transaction` | `$transaction` mockado executando o callback com `tx` | `tx.conversation.updateMany` com `where: { id, status: "active" }` e `data: { status: "abuse", badStreak, finishedAt, lastActivity: finishedAt }`; `tx.message.create` com `role: "assistant"` e a despedida; devolve `true` |
| `does not write the farewell when the conversation is no longer active` | `updateMany` devolve `{ count: 0 }` | `tx.message.create` não chamado; devolve `false` |
| `passes the streak increment to the update` | `updateConversation` com `badStreak: { increment: 1 }` | `prisma.conversation.update` recebe o objeto de incremento |
| `does not expire an abuse conversation` | `findUnique` devolve `abuse` com `lastActivity` de 20 min atrás, em `findOrCreateConversation` e em `getConversationStatus` | `prisma.conversation.update` não chamado; status `abuse` |

**`src/conversations/conversations.controller.spec.ts`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `answers 200 on the messages route` | `Reflect.getMetadata(HTTP_CODE_METADATA, ConversationsController.prototype.createMessage)` | `200` |
| `passes the abuse closure response through` | Serviço devolve a resposta do encerramento | o controller devolve o mesmo objeto |

**`src/core/prisma/prisma-migrations.spec.ts`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `adds the abuse status and the bad streak counter` | Lê `prisma/migrations/20261204000000_abuse_bad_streak/migration.sql` | contém `ALTER TYPE "Status" ADD VALUE 'abuse'` e `ADD COLUMN "badStreak" INTEGER NOT NULL DEFAULT 0` |
| `declares abuse and badStreak in the schema` | Lê `prisma/schema.prisma` | o enum `Status` tem `abuse`; `Conversation` tem `badStreak Int @default(0)` |

**`test/app.e2e-spec.ts`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `returns 200 and response shape when body is valid` | Substitui o teste que esperava 201 | status 200 e a mesma forma de resposta |
| `returns 200 with the abuse closure response` | `processMessage` mockado devolvendo a resposta do encerramento | status 200; `content` igual à despedida; `conversation.status` `abuse` |
