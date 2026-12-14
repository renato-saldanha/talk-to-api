# Especificação técnica: Strikes por IP e bloqueio de 7 dias

## Section 1: Technical Overview

**What:** com `DEMO_MODE=1`, cada conversa encerrada por abuso (o evento `onAbuseClosed` da F02) registra um strike para o hash do IP da requisição na tabela `usage_counters`. Quando os strikes dos últimos `ABUSE_BLOCK_DAYS` dias (padrão 7) chegam a `ABUSE_STRIKES_TO_BLOCK` (padrão 3), o IP fica bloqueado por `ABUSE_BLOCK_DAYS` dias, contados do strike que completou o limite. A resposta desse encerramento ganha `ipBlocked: true` e `blockMessage`. Enquanto o bloqueio vale, o `MessageProtectionGuard` responde 403 com a mesma mensagem logo depois da checagem de `DEMO_MODE`, antes de qualquer contador de uso, e a requisição não chega ao serviço. A limpeza diária passa a preservar strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias.

**Why:** a regra por conversa da F02 se contorna com F5, porque cada carregamento gera um telefone novo. O strike precisa ficar no IP, que é o que a página não troca, e o bloqueio precisa ser checado antes dos contadores para que um IP bloqueado não consuma a cota por IP nem a global (PRD §2, "Cota de todos" e "F5 zera o controle"). Guardar tudo em `usage_counters` evita migration e reaproveita a fonte única de contadores que já funciona entre instâncias serverless.

**Scope:**

**Included:**
- Strike por encerramento por abuso, qualquer que seja a regra do evento (`repetition`, `no_text` e, quando F03 e F07 existirem, `gibberish` e `no_progress`), só com `DEMO_MODE=1` e IP diferente de `unknown`.
- Bloqueio no `ABUSE_STRIKES_TO_BLOCK`-ésimo strike dentro da janela de `ABUSE_BLOCK_DAYS` dias; duração de `ABUSE_BLOCK_DAYS` dias a partir do strike que completou o limite; strikes anteriores ao início do último bloqueio deixam de contar.
- Leitura de `ABUSE_STRIKES_TO_BLOCK` e `ABUSE_BLOCK_DAYS` com a mesma regra de `ABUSE_BAD_STREAK` (inteiro decimal maior ou igual a 1, espaços nas pontas ignorados; senão, o padrão).
- Checagem do bloqueio no guard, na ordem chaves → `DEMO_MODE` → bloqueio → minuto → dia → global; 403 com a mensagem de bloqueio, sem incrementar contador e sem chegar ao serviço.
- Mensagem de bloqueio fixa, com a linha de contato só quando `CONTACT_EMAIL` tem valor.
- Resposta do 3º strike: a resposta da F02 com `ipBlocked: true` e `blockMessage`.
- `purgeOlderThanDays(2)` preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias.
- Logs: `console.warn` por strike e por bloqueio, só com o hash; `console.error` quando a gravação do strike falha.
- Contratos de saída (Provides): para a F05, `ipBlocked`, `blockMessage` e o 403; para a F06, `UsageLimitService.getBlockStatus` e `buildBlockMessage` (Section 5).
- Documentação: README (seção "Proteção contra abuso", tabela de códigos com o 403, variáveis, desbloqueio manual), CHANGELOG (`[Unreleased]`) e `.env.example`.
- Contrato de entrada (Consumes, F02): `ProcessMessageOptions.onAbuseClosed` e `AbuseClosedEvent` (`conversationId`, `finishedAt`) de `src/conversations/abuse-closure.ts`.

**Excluded:**
- Interface de teste (aviso de bloqueio, estado bloqueada): é da F05. Até lá, a interface mostra o 403 como erro.
- Endpoint de consulta de bloqueio ao carregar a página: é da F06, que usa `getBlockStatus` e `buildBlockMessage`.
- As regras `gibberish` e `no_progress` e o tipo que as inclui: são da F03 e da F07. A F04 só lê `conversationId` e `finishedAt` do evento.
- O que o PRD põe fora do escopo: tela ou endpoint de desbloqueio, alertas, bloqueio por faixa de IP, abuso distribuído entre IPs e mudança dos limites por minuto, por dia e global.

## Section 2: Architecture Impact

Componentes afetados:
- `src/services/abuse-block.ts` (novo): constantes, leitura das variáveis, mensagem de bloqueio, chaves de `usage_counters` e linhas de log.
- `src/services/usage-limit.service.ts` (modificado): `recordStrike`, `getBlockStatus` e a limpeza que preserva strikes e bloqueios.
- `src/conversations/message-protection.guard.ts` (modificado): `getClientIpHash` exportado e checagem do bloqueio antes dos contadores.
- `src/conversations/abuse-strike.service.ts` (novo): ouvinte `onAbuseClosed` por requisição, que registra o strike e guarda se houve bloqueio.
- `src/conversations/conversations.controller.ts` e `src/conversations/conversations.module.ts` (modificados): passam o ouvinte e acrescentam `ipBlocked` e `blockMessage`.
- Sem mudança: `ConversationsService`, `ConversationService`, o grafo, o schema do Prisma, as migrations e o frontend.

```mermaid
graph TD
    A["POST /conversations/:phoneNumber/messages"] --> B["MessageProtectionGuard"]
    B --> C{"chaves e DEMO_MODE"}
    C -->|"DEMO_MODE=1"| D["UsageLimitService.getBlockStatus(hash)"]
    D -->|"bloqueado"| E["403 com a mensagem de bloqueio"]
    D -->|"livre"| F["contadores: minuto, dia, global e limpeza"]
    C -->|"sem DEMO_MODE"| G["ConversationsController.createMessage"]
    F --> G
    G --> H["AbuseStrikeService.forRequest(req)"]
    H --> I["ConversationsService.processMessage(..., onAbuseClosed)"]
    I -->|"encerramento por abuso (F02)"| J["ouvinte: UsageLimitService.recordStrike"]
    J --> K[("PostgreSQL: usage_counters")]
    D --> K
    I --> L{"bloqueou?"}
    L -->|"sim"| M["200 com a despedida, ipBlocked e blockMessage"]
    L -->|"não"| N["200 como na F02"]
```

## Section 3: Technical Decisions

**Decisions and assumptions:**

| ID | Decision or assumption | Source | Status | Depends on |
|----|------------------------|--------|--------|------------|
| D-01 | A funcionalidade inteira está no escopo; o PRD não tem blocos Core/Full para a F04 | PRD §6 F04; política Batch Mode | decided | PRD §6 F04 |
| D-02 | Nível `medium` (vários componentes em duas camadas, sem migration); zonas vermelhas no cabeçalho do contrato | `references/feature-template.md`; `.claude/rules/zonas-vermelhas.md` | decided | PRD §6 F04 |
| D-03 | Strike é uma linha `abuse-strike:<hash>:<conversationId>` em `usage_counters`, com `count` 1 e `updatedAt` igual ao `finishedAt` do evento; gravada com `ON CONFLICT DO NOTHING`, então um encerramento gera no máximo um strike | PRD §6 F04 Registro; Regra 5; `.claude/rules/dados.md` | decided | PRD §6 F04 |
| D-04 | Bloqueio é a linha `abuse-block:<hash>`, com `updatedAt` igual ao momento do strike que completou o limite; um novo bloqueio do mesmo hash sobrescreve o momento | PRD §6 F04 Regra do bloqueio | decided | PRD §6 F04 |
| D-05 | Janela estrita: um strike conta enquanto tem menos de `ABUSE_BLOCK_DAYS` dias; o bloqueio vale enquanto `agora < bloqueio + ABUSE_BLOCK_DAYS dias`. No limite exato, o strike já não conta e o IP já está liberado | PRD §6 F04 ("últimos 7 dias", "Depois de 7 dias") | assumed | PRD §6 F04, §9 F04 |
| D-06 | A duração do bloqueio é lida de `ABUSE_BLOCK_DAYS` a cada checagem, não congelada no momento do bloqueio: mudar a variável encurta ou alonga os bloqueios em curso. Aprovado pelo dono em 2026-12-14 | recomendação (o PRD não diz) | decided | PRD §6 F04 |
| D-07 | Só contam os strikes com momento posterior ao início do último bloqueio do hash; o strike que completou o limite tem o mesmo momento do bloqueio e deixa de contar quando o bloqueio termina | PRD §6 F04 ("os strikes anteriores a ele deixam de contar") | decided | PRD §6 F04 |
| D-08 | `ABUSE_STRIKES_TO_BLOCK` e `ABUSE_BLOCK_DAYS` são lidas a cada uso por funções de `src/services/abuse-block.ts`, com a regra de `getAbuseBadStreakLimit` (`trim`, `/^\d+$/`, inteiro seguro maior ou igual a 1); `abc`, `0`, `-2`, `2.5`, vazio, `1e2` e `0x5` caem em 3 e 7; o módulo fica em `services` porque a limpeza também lê o limite. A leitura repete a de `getAbuseBadStreakLimit` de propósito: extrair um auxiliar comum seria refatoração não pedida (Regra 19), como decide também a spec da F07 (D-04) | `src/conversations/abuse-closure.ts`; `.claude/rules/limites-criticos.md`; `.claude/rules/arquitetura.md` | decided | PRD §6 F04 |
| D-09 | `CONTACT_EMAIL` é lida a cada uso, com `trim`; vazia ou só com espaços conta como ausente. Os três parágrafos da mensagem são unidos por `"\n\n"`, como a despedida da F02 | PRD §6 F04 Email de contato; Regra 14 | decided | PRD §6 F04 |
| D-10 | O guard responde 403 com `HttpException(buildBlockMessage(), FORBIDDEN)`: corpo `{ statusCode: 403, message }`, a forma dos 429 e 503 de hoje | `src/conversations/message-protection.guard.ts` | decided | PRD §6 F04 Ordem no guard |
| D-11 | O strike é registrado pelo ouvinte `onAbuseClosed` que o controller passa a `processMessage`, criado por `AbuseStrikeService.forRequest(req)`; o controller acrescenta `ipBlocked` e `blockMessage` depois que `processMessage` devolve. `ConversationsService` não muda | spec da F02, Section 3 (evento para a F04) | decided | PRD §6 F02 Provides |
| D-12 | Sem `DEMO_MODE=1` ou com `getClientIp(req) === "unknown"`, `forRequest` não cria ouvinte. O hash vem de `getClientIpHash(req)`, exportado do guard e usado pelo guard e pelo ouvinte, para que o hash do strike seja o mesmo do bloqueio | PRD §6 F04; Regras 10 e 12 | decided | PRD §6 F04 |
| D-13 | `purgeOlderThanDays(days)` mantém a assinatura e não apaga linhas com prefixo `abuse-` cujo `updatedAt` tem menos de `ABUSE_BLOCK_DAYS` dias; as demais seguem a regra de hoje | PRD §6 F04 Limpeza; Regra 13 | decided | PRD §6 F04 |
| D-14 | Logs: `Strike de abuso registrado ipHash=<hash> strikes=<n> conversationId=<id>` e `IP bloqueado por abuso ipHash=<hash> blockedAt=<ISO 8601 UTC> days=<n>` em `console.warn`; `Falha ao registrar o strike de abuso ipHash=<hash> conversationId=<id>` em `console.error`; escrita protegida como o `writeLog` da F02 | PRD §6 F04 Logs; Regra 9; `src/conversations/conversations.service.ts` | decided | PRD §6 F04 |
| D-15 | Falha ao gravar o strike: o ouvinte captura o erro, registra o `console.error` e não marca bloqueio; o encerramento da F02 segue e a resposta sai sem `ipBlocked` | PRD §6 F04 Error Handling | decided | PRD §6 F04 |
| D-16 | Falha ao ler o bloqueio no guard se propaga como as falhas de `hit`: 500, sem contador e sem chegar ao serviço | PRD §6 F04 Error Handling; `.claude/rules/integracoes.md` (falhar fechado) | decided | PRD §6 F04 |
| D-17 | Desbloqueio manual no README: calcular o hash (`printf %s '<ip>' \| sha256sum \| cut -c1-16`) e `DELETE FROM usage_counters WHERE key = 'abuse-block:<hash>' OR key LIKE 'abuse-strike:<hash>:%'` | PRD §6 F04 Desbloqueio manual | decided | PRD §6 F04 |
| D-18 | Relógio: o momento do strike é o `finishedAt` do evento, e `getBlockStatus` recebe `now` como parâmetro; as consultas de strike e bloqueio comparam com parâmetros, não com `NOW()`. A limpeza continua com `NOW()` do banco | `.claude/rules/testes.md` (relógio por parâmetro) | decided | PRD §6 F04 |
| D-19 | Concorrência: o strike é inserido antes da contagem, então ao menos um de dois encerramentos simultâneos do mesmo IP conta todos os strikes; o bloqueio é um upsert, e os dois podem responder `ipBlocked: true` | `src/services/usage-limit.service.ts` (padrão atômico) | assumed | PRD §6 F04 |
| D-20 | Bloqueia quando strikes na janela `>=` limite, não só `==`, para que um strike a mais por concorrência não escape | PRD §6 F04 Regra do bloqueio | decided | PRD §6 F04 |
| D-21 | Sem `## Service` no contrato: nenhum critério da F04 verifica direto o que a F06 consome | `references/contract-template.md` (Service Admission Rule) | decided | PRD §8 |
| D-22 | Os eventos `gibberish` e `no_progress` do critério vêm de um dublê de `ConversationsService` que chama o ouvinte recebido (Preparation Pattern); a F04 não amplia o tipo `AbuseRule` | PRD §9 F04 (eventos sintéticos); SKILL.md (Preparation Pattern) | decided | PRD §8 |
| D-23 | Superfícies do contrato: `HTTP API` e `Documentation` (extensão já usada na F02) | PRD §6 F04 Provides e Documentação | decided | PRD §9 F04 |
| D-24 | Gate de qualidade: o comando de verificação do `core.md`, o mesmo da CI | `.claude/rules/core.md`; `.github/workflows/ci.yml` | decided | — |
| D-25 | Prerequisites como os da F02; dados sintéticos: IPs de documentação (RFC 5737, RFC 3849) e `contato@example.com` | `docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/contract.md`; Regra 28 | decided | — |

**Project rules applied**

| Rule | Component | How this spec honors it | Contract item |
|------|-----------|-------------------------|---------------|
| `regras-inviolaveis.md` Regra 5: no máximo um encerramento e um strike por turno | ouvinte em `abuse-strike.service.ts`; chave do strike | um strike por conversa (D-03) | API-STRIKE-01 |
| `regras-inviolaveis.md` Regra 7: uma só mensagem de bloqueio | `buildBlockMessage` | a resposta do 3º strike e o 403 usam a mesma função | API-BLOQUEIO-01, API-MENSAGEM-01 |
| `regras-inviolaveis.md` Regra 9: log sem conteúdo | linhas de log novas | só hash, número, id e momento (D-14); o log do encerramento é o da F02 | API-STRIKE-01 |
| `regras-inviolaveis.md` Regra 10: IP só como hash | guard, ouvinte, `usage_counters`, logs | `getClientIpHash` único; o IP em texto não é gravado nem logado | API-LOG-01 |
| `regras-inviolaveis.md` Regra 11: bloqueio antes de qualquer contador | `MessageProtectionGuard` | checagem logo depois de `DEMO_MODE` | API-BLOQUEIO-02, API-ORDEM-01 |
| `regras-inviolaveis.md` Regra 12: strike só no modo demonstração e com IP conhecido | `AbuseStrikeService.forRequest` | sem ouvinte nos dois casos (D-12) | API-DEMO-01, API-DEMO-02 |
| `regras-inviolaveis.md` Regra 13: a limpeza preserva strikes e bloqueios | `purgeOlderThanDays` | filtro por prefixo e idade (D-13) | API-LIMPEZA-01 |
| `regras-inviolaveis.md` Regra 14: email fora do repositório | `getContactEmail`, `.env.example` | lido do ambiente; `.env.example` com valor vazio | API-MENSAGEM-01, DOC-DOCUMENTACAO-03 |
| `regras-inviolaveis.md` Regra 15: aviso de bloqueio sem "Erro:" | `buildBlockMessage` | o texto começa com "Seu IP"; o estilo na interface é da F05 | API-MENSAGEM-01 |
| `regras-inviolaveis.md` Regras 16, 20, 21, 22, 27 e 28 (processo, segredo, dado sintético) | entrega e sondas | gate do contrato; sondas sem `.env*`; IPs de documentação | — processo, conferido na revisão da PR |
| `regras-inviolaveis.md` Regra 23: documentação no mesmo ciclo | README, CHANGELOG | Stage 3 do plano | DOC-DOCUMENTACAO-01, DOC-DOCUMENTACAO-02 |
| `limites-criticos.md`: 3 strikes em 7 dias; 7 dias de bloqueio; constantes nomeadas | `abuse-block.ts` | `DEFAULT_ABUSE_STRIKES_TO_BLOCK` e `DEFAULT_ABUSE_BLOCK_DAYS` no topo do módulo | API-LIMITE-01, API-EXPIRACAO-01, API-JANELA-01 |
| `zonas-vermelhas.md`: declarar, menor mudança, teste da classe, entrega marcada | guard, `usage-limit.service.ts`, controller | cabeçalho do contrato; teste de classe com semente fixa (Section 7) | API-LOG-01 |
| `arquitetura.md`: camadas e configuração num ponto | `abuse-block.ts` em `services`; ouvinte em `conversations` | `conversations` não usa o Prisma; `services` não importa `conversations` | — conferido na revisão; nenhuma superfície observa camadas |
| `convencoes-typescript.md`: tipos de retorno, erros, logs, constantes | módulos novos | sem `catch {}` vazio; funções exportadas tipadas | — conferido pelo lint e pela revisão |
| `dados.md`: strikes e bloqueios em `usage_counters`, sem migration; valor nunca interpolado | `UsageLimitService` | consultas com parâmetros do `$queryRaw` (Section 6) | API-BLOQUEIO-01 |
| `integracoes.md`: falhar fechado | guard | leitura do bloqueio que falha responde 500 (D-16) | API-FALHAS-02 |
| `testes.md`: contador mockado no guard; 0 chamadas ao LLM com IP bloqueado; guarda que falha aberto contra serviço real | guard, ouvinte | testes do guard e integração com PostgreSQL (Section 7) | API-BLOQUEIO-02, API-FALHAS-01 |
| `documentacao.md`: `docs/` é entregável; Mermaid com rótulos entre aspas | esta spec, README | números do README conferidos; rótulos com aspas | — conferido na revisão |

**Baseline probes**

| Item | Claim | Command | Observed (copied) | Verdict |
|------|-------|---------|-------------------|---------|
| API-STRIKE-01, 02, API-BLOQUEIO-01, 03, API-EXPIRACAO-01, 02, API-JANELA-01, API-DEMO-01, 02, API-LIMITE-01, API-FALHAS-01, API-LOG-01 (precondição) | Com as regras da F02 e o dublê que não muda a etapa, "oi" quatro vezes encerra no 4º, "😀", "👍", "(*&%" encerra no 3º e "Oi" como 1ª mensagem é válida; o guard identifica o IP e o hash de cada item, e `unknown` sem cabeçalhos nem `req.ip` | `node -r ts-node/register/transpile-only probe-f04.js` | `REPETICAO: 1:valid:0 2:repetition:1 3:repetition:2 4:repetition:ENCERRA(3)`; `SEM_TEXTO: 1:no_text:1 2:no_text:2 3:no_text:ENCERRA(3)`; `OI: 1:valid:0`; `SEM_IP: ip=unknown hash=b23a6a8439c0dde5`; `X_REAL_IP: ip=203.0.113.91 hash=5cb361bde8cc20be`; `XFF_LISTA: ip=203.0.113.92 hash=9d0fbf05eaf118e1`; `X_REAL_IP_V6: ip=2001:db8::93 hash=433147e10fef1b03`; `XFF_V6: ip=2001:db8::94 hash=2ef01e92c298d426`; `OS_DOIS: ip=203.0.113.95 hash=c7289a42a3694032` | holds |
| API-STRIKE-01, 02, API-BLOQUEIO-01, API-FALHAS-01 (precondição) | A F02 chama o ouvinte uma vez por encerramento, com `conversationId` e `finishedAt`, e um erro do ouvinte não desfaz o encerramento | `npx jest src/conversations/conversations.service.spec.ts -t "listener"` | `√ notifies the abuse listener once`; `√ does not notify the listener below the limit`; `√ keeps the closure when the listener throws`; `√ keeps the closure when the listener throws synchronously`; `Tests: 36 skipped, 5 passed, 41 total` | holds |
| API-ORDEM-01 (linhas 1 e 2), API-DEMO-01, API-FALHAS-02, API-LIMPEZA-01, API-LOG-01 (precondição e ausências) | Sem a chave do LLM o guard responde 503 antes de tudo; sem `DEMO_MODE` não toca contador; uma falha do contador rejeita antes do controller; a 1ª requisição do dia chama a limpeza; o guard não escreve o IP em log | `node -r ts-node/register/transpile-only probe-f04.js` | `GUARD_SEM_CHAVE: resultado=HttpException 503; chaves=[]`; `GUARD_SEM_DEMO: resultado=true; chaves=[]; purges=0`; `GUARD_FALHA_LEITURA: resultado=Error; chaves=[]`; `GUARD_DEMO: resultado=true; chaves=["ip-min:0a45682780019ce2:2026-12-08T16:17","ip-day:0a45682780019ce2:2026-12-08","global:2026-12-08"]; purges=1; log com o IP=false` | holds |
| API-BLOQUEIO-02, API-ORDEM-01 (linha 3), API-MENSAGEM-01, API-EXPIRACAO-01 (linhas 403) | Requisição de IP bloqueado responde 403 sem incrementar os contadores e sem passar pelo limite por minuto | `node -r ts-node/register/transpile-only probe-f04.js` | `GUARD_DEMO: resultado=true; chaves=["ip-min:0a45682780019ce2:2026-12-08T16:17","ip-day:0a45682780019ce2:2026-12-08","global:2026-12-08"]` e `GUARD_MINUTO_ESTOURADO: resultado=HttpException 429` | changed-by-feature (checagem de `getBlockStatus` em `MessageProtectionGuard.canActivate`, logo depois de `DEMO_MODE`) |
| API-LIMPEZA-01 | A limpeza preserva o bloqueio de 3 dias e o strike de 5 dias, e apaga o contador de 3 dias e o strike de 8 dias | `grep -n -A4 "async purgeOlderThanDays" src/services/usage-limit.service.ts` | `24-      DELETE FROM "usage_counters"`; `25-      WHERE "updatedAt" < NOW() - (${days} * INTERVAL '1 day')` | changed-by-feature (filtro por prefixo e idade em `UsageLimitService.purgeOlderThanDays`); a parte "apaga" já vale hoje |
| DOC-DOCUMENTACAO-03 | Nenhum arquivo versionado tem endereço de email | `git grep -c -I -E "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"; echo "exit=$?"` | `exit=1` (nenhuma linha antes) | holds |

As sondas rodaram no Node 24.11.1, o único instalado nesta máquina; a CI usa Node 20, e nenhuma linha depende de diferença entre as versões (sem API nova do Node). O script ficou na raiz do repositório só enquanto rodou e não faz parte da entrega.

**`probe-f04.js`**

```js
// probe-f04.js: sonda de base da F04. Roda sobre o código atual (antes da F04),
// sem banco, sem rede e sem provedor de IA.
// Rodar da raiz do repositório: node -r ts-node/register/transpile-only probe-f04.js
require("reflect-metadata");
const { createHash } = require("crypto");
const { classifyMessage } = require("./src/conversations/message-classifier");
const { previousLeadContent } = require("./src/conversations/abuse-closure");
const {
  MessageProtectionGuard,
  getClientIp,
} = require("./src/conversations/message-protection.guard");

// R1: as sequências dos itens, com as regras da F02 (limite 3) e o roteiro do
// dublê do agente, que não muda a etapa collect_name para essas mensagens.
function run(label, contents) {
  const history = [];
  let streak = 0;
  const out = [];
  contents.forEach((content, i) => {
    const id = "m" + i;
    history.push({ id, role: "user", content });
    const cls = classifyMessage(content, previousLeadContent(history, id));
    if (cls !== "valid" && streak + 1 >= 3) {
      out.push(`${i + 1}:${cls}:ENCERRA(${streak + 1})`);
      return;
    }
    streak = cls === "valid" ? 0 : streak + 1;
    out.push(`${i + 1}:${cls}:${streak}`);
    history.push({ id: "a" + i, role: "assistant", content: "Resposta do agente." });
  });
  console.log(`${label}: ${out.join(" ")}`);
}
run("REPETICAO", ["oi", "oi", "oi", "oi"]);
run("SEM_TEXTO", ["😀", "👍", "(*&%"]);
run("OI", ["Oi"]);

// R2: o IP que o guard identifica e o hash de 16 caracteres.
const hash = (ip) => createHash("sha256").update(ip).digest("hex").slice(0, 16);
const reqs = [
  ["SEM_IP", { headers: {}, ip: undefined }],
  ["X_REAL_IP", { headers: { "x-real-ip": "203.0.113.91" }, ip: "::ffff:127.0.0.1" }],
  ["XFF_LISTA", { headers: { "x-forwarded-for": "203.0.113.92, 10.0.0.1" }, ip: "::ffff:127.0.0.1" }],
  ["X_REAL_IP_V6", { headers: { "x-real-ip": "2001:db8::93" }, ip: "::ffff:127.0.0.1" }],
  ["XFF_V6", { headers: { "x-forwarded-for": "2001:db8::94" }, ip: "::ffff:127.0.0.1" }],
  ["OS_DOIS", { headers: { "x-real-ip": "203.0.113.95", "x-forwarded-for": "203.0.113.96" }, ip: "::ffff:127.0.0.1" }],
];
for (const [label, req] of reqs) {
  const ip = getClientIp(req);
  console.log(`${label}: ip=${ip} hash=${hash(ip)}`);
}

// R4: o guard de hoje, com um contador falso que registra as chaves.
async function guardRun(label, env, ip, hitImpl) {
  const saved = { ...process.env };
  Object.assign(process.env, { LLM_API_KEY: "sk-test-f04", PINECONE_API_KEY: "pcsk_test_f04" });
  delete process.env.DEMO_MODE;
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const keys = [];
  let purges = 0;
  const usage = {
    hit: hitImpl || (async (key) => (keys.push(key), 1)),
    purgeOlderThanDays: async () => {
      purges += 1;
    },
  };
  const lines = [];
  const orig = { warn: console.warn, error: console.error, log: console.log };
  for (const k of Object.keys(orig)) console[k] = (...a) => lines.push(a.join(" "));
  const context = { switchToHttp: () => ({ getRequest: () => ({ headers: { "x-real-ip": ip } }) }) };
  let result;
  try {
    result = await new MessageProtectionGuard(usage).canActivate(context);
  } catch (e) {
    result = `${e.constructor.name}${e.getStatus ? " " + e.getStatus() : ""}`;
  }
  Object.assign(console, orig);
  process.env = saved;
  const leaked = lines.some((l) => l.includes(ip));
  console.log(`${label}: resultado=${result}; chaves=${JSON.stringify(keys)}; purges=${purges}; log com o IP=${leaked}`);
}

(async () => {
  await guardRun("GUARD_DEMO", { DEMO_MODE: "1" }, "203.0.113.22");
  await guardRun("GUARD_SEM_DEMO", {}, "203.0.113.41");
  await guardRun("GUARD_FALHA_LEITURA", { DEMO_MODE: "1" }, "203.0.113.72", async () => {
    throw new Error("falha do banco");
  });
  await guardRun("GUARD_SEM_CHAVE", { DEMO_MODE: "1", LLM_API_KEY: undefined, OPENAI_API_KEY: undefined }, "203.0.113.81");
  await guardRun("GUARD_MINUTO_ESTOURADO", { DEMO_MODE: "1" }, "203.0.113.81", async () => 7);
})();
```

**Assumptions:** `updatedAt` é `TIMESTAMP(3)` sem fuso, e o Prisma grava `Date` em UTC; a integração (Section 7) prova que o `Date` parâmetro e o `NOW()` da limpeza ficam na mesma escala. O `X-Real-IP` da Vercel é o IP do visitante, como o guard já supõe.

**Needs owner:** D-06, a duração congelada ou lida a cada checagem. Aplicada a recomendação (lida a cada checagem), que deixa o dono encurtar um bloqueio em curso pela variável; congelar exigiria guardar a duração na linha do bloqueio e mudaria as linhas de `API-EXPIRACAO-01`.

## Section 4: Component Overview

**Backend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `src/services/abuse-block.ts` | New | Regras puras do bloqueio | `DEFAULT_ABUSE_STRIKES_TO_BLOCK` (3) e `DEFAULT_ABUSE_BLOCK_DAYS` (7) no topo; `getAbuseStrikesToBlock()`, `getAbuseBlockDays()`, `getContactEmail()`; `buildBlockMessage()`; chaves `abuse-strike:` e `abuse-block:`; linhas de log de strike, bloqueio e falha |
| `src/services/usage-limit.service.ts` | Modified | Strikes, bloqueio e limpeza em `usage_counters` | `recordStrike(ipHash, conversationId, at)`; `getBlockStatus(ipHash, now)`; `purgeOlderThanDays(days)` preservando `abuse-` com menos de `ABUSE_BLOCK_DAYS` dias |
| `src/conversations/message-protection.guard.ts` | Modified | Bloqueio antes dos contadores (zona vermelha) | `getClientIpHash(req)` exportado; depois de `DEMO_MODE`, `getBlockStatus` e 403; o resto da ordem não muda |
| `src/conversations/abuse-strike.service.ts` | New | Ouvinte do encerramento por requisição | `forRequest(req)` devolve `{ options, blocked() }`; sem ouvinte sem `DEMO_MODE=1` ou com IP `unknown`; registra o strike, escreve os logs e captura a falha |
| `src/conversations/conversations.controller.ts` | Modified | Resposta do 3º strike | `@Req()`; passa `options` a `processMessage`; com `blocked()`, devolve a resposta com `ipBlocked: true` e `blockMessage` |
| `src/conversations/conversations.module.ts` | Modified | Injeção | provider `AbuseStrikeService` |

**Documentação e configuração:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `README.md` | Modified | Documentação | "Proteção contra abuso" com strikes e bloqueio; `403` na tabela de códigos; as três variáveis; desbloqueio manual (D-17); "Destaques técnicos" e "Limitações" sem contradição |
| `CHANGELOG.md` | Modified | Histórico | entrada em `[Unreleased]` (Added) |
| `.env.example` | Modified | Exemplo | `ABUSE_STRIKES_TO_BLOCK=3`, `ABUSE_BLOCK_DAYS=7`, `CONTACT_EMAIL=` vazio |

**Database:** sem migration. Strikes e bloqueios usam a tabela `usage_counters` existente (Section 6).

## Section 5: API Contracts

**Endpoint: enviar mensagem (mudanças da F04)**
- **Method:** POST
- **Path:** `/conversations/:phoneNumber/messages`
- **Authentication:** nenhuma; `MessageProtectionGuard`

Request sem mudança (`{ "content": string }`, de 1 a 500 caracteres).

**Response (200, encerramento que gerou o bloqueio):**

| Field | Type | Description |
|-------|------|-------------|
| `type`, `content`, `conversation` | — | iguais à resposta de encerramento da F02 |
| `ipBlocked` | `true` | só no encerramento que bloqueou o IP; ausente nos demais |
| `blockMessage` | `string` | a mensagem de bloqueio; ausente nos demais |

```json
{
  "type": "text",
  "content": "Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!",
  "conversation": { "phoneNumber": "5511900000423", "status": "abuse", "funnelStep": "collect_name", "variables": {} },
  "ipBlocked": true,
  "blockMessage": "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏\n\nSe acha que foi um engano, fale comigo em contato@example.com.\n\nObrigada pela compreensão!"
}
```

**Response (403, IP bloqueado):**

```json
{ "statusCode": 403, "message": "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏\n\nObrigada pela compreensão!" }
```

(exemplo sem `CONTACT_EMAIL`)

**Error Codes (novos ou alterados):**

| Code | HTTP Status | Description |
|------|-------------|-------------|
| IP bloqueado | 403 | `DEMO_MODE=1` e bloqueio em vigor para o hash do IP; nenhum contador muda e o serviço não é chamado |
| Falha ao ler o bloqueio | 500 | erro do banco na checagem do guard; mesma resposta das falhas dos contadores |

**Interface programática (para F05 e F06):**

| Símbolo | Módulo | Assinatura | Comportamento |
|---|---|---|---|
| `buildBlockMessage` | `src/services/abuse-block.ts` | `(): string` | a mensagem de bloqueio, com a linha de contato só com `CONTACT_EMAIL` |
| `getAbuseStrikesToBlock`, `getAbuseBlockDays` | `src/services/abuse-block.ts` | `(): number` | limites lidos a cada chamada (D-08) |
| `UsageLimitService.getBlockStatus` | `src/services/usage-limit.service.ts` | `(ipHash: string, now: Date): Promise<{ blocked: false } \| { blocked: true; blockedAt: Date; days: number }>` | situação do bloqueio (D-05, D-06) |
| `UsageLimitService.recordStrike` | idem | `(ipHash: string, conversationId: string, at: Date): Promise<{ strikes: number; blocked: boolean }>` | grava o strike, conta a janela e grava o bloqueio quando alcança o limite |
| `getClientIpHash` | `src/conversations/message-protection.guard.ts` | `(req: { headers?: Record<string, unknown>; ip?: string }): string` | hash de 16 caracteres do IP de `getClientIp` |

## Section 6: Data Model

Sem migration (PRD §6 F04). Linhas novas na tabela existente:

**Table: `usage_counters`**

| Chave (`key`) | `count` | `updatedAt` | Significado |
|---|---|---|---|
| `abuse-strike:<ipHash>:<conversationId>` | 1 | `finishedAt` do encerramento | um strike do IP, de uma conversa |
| `abuse-block:<ipHash>` | 1 | momento do strike que completou o limite | bloqueio do IP; vale até `updatedAt + ABUSE_BLOCK_DAYS dias` |
| `ip-min:…`, `ip-day:…`, `global:…` | contagem | último incremento | contadores de hoje, sem mudança |

`<ipHash>` tem 16 caracteres hexadecimais; o IP em texto nunca é gravado. A chave primária `key` já indexa as buscas por igualdade e por prefixo (`LIKE 'abuse-strike:<ipHash>:%'`).

**Consultas** (valores sempre como parâmetros do `$queryRaw`/`$executeRaw`; `$windowStart` = `at − ABUSE_BLOCK_DAYS dias`):

```sql
-- recordStrike: grava, conta a janela depois do último bloqueio e, no limite, bloqueia
INSERT INTO "usage_counters" ("key", "count", "updatedAt")
VALUES ($strikeKey, 1, $at) ON CONFLICT ("key") DO NOTHING;

SELECT COUNT(*)::int AS "strikes" FROM "usage_counters"
WHERE "key" LIKE $strikePrefix
  AND "updatedAt" > $windowStart
  AND "updatedAt" > COALESCE(
    (SELECT "updatedAt" FROM "usage_counters" WHERE "key" = $blockKey), '-infinity');

INSERT INTO "usage_counters" ("key", "count", "updatedAt")
VALUES ($blockKey, 1, $at)
ON CONFLICT ("key") DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt";

-- getBlockStatus: bloqueado se o bloqueio começou há menos de ABUSE_BLOCK_DAYS dias
SELECT "updatedAt" FROM "usage_counters" WHERE "key" = $blockKey;

-- purgeOlderThanDays
DELETE FROM "usage_counters"
WHERE "updatedAt" < NOW() - ($days * INTERVAL '1 day')
  AND NOT ("key" LIKE 'abuse-%' AND "updatedAt" >= NOW() - ($blockDays * INTERVAL '1 day'));
```

## Section 7: Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `src/services/abuse-block.spec.ts` | Unit | regras puras | 100% |
| `src/services/usage-limit.service.spec.ts` | Unit | SQL e parâmetros | 90% |
| `src/conversations/message-protection.guard.spec.ts` | Unit | ordem e 403 | 95% |
| `src/conversations/abuse-strike.service.spec.ts` | Unit | ouvinte | 95% |
| `src/conversations/conversations.controller.spec.ts` | Unit | resposta do 3º strike | 90% |
| `src/conversations/ip-block.class.spec.ts` | Class | Regras 10 e 11 | lote inteiro |
| `test/integration/usage-limit.db.integration.spec.ts` | Integration | PostgreSQL real | cenários do PRD |
| `test/app.e2e-spec.ts` | E2E | camada HTTP | 403 e 3º strike |

**`abuse-block.spec.ts`:** `lê os limites válidos` (`2`, `" 2 "`, `1`); `cai no padrão com valor inválido` (`abc`, `0`, `-2`, `2.5`, vazio, `1e2`, `0x5`, ausente → 3 e 7); `monta a mensagem com o email` (com e sem espaços nas pontas); `omite a linha sem email` (ausente, vazio, só espaços; resto idêntico); `linhas de log só com hash` (formato de D-14).

**`usage-limit.service.spec.ts`:** `recordStrike` envia a chave e `at` como parâmetros e devolve `blocked` só com strikes `>=` limite; `getBlockStatus` devolve `blocked: false` sem linha e depois de `ABUSE_BLOCK_DAYS` dias; a limpeza envia os dois prazos.

**`message-protection.guard.spec.ts`:** chaves ausentes respondem 503 sem consultar o bloqueio; sem `DEMO_MODE`, nem bloqueio nem `hit`; IP bloqueado responde 403 com `buildBlockMessage()` e 0 chamadas a `hit` e à limpeza (contador mockado, `testes.md`); IP livre segue para os contadores; leitura que falha rejeita sem `hit`.

**`abuse-strike.service.spec.ts`:** sem `DEMO_MODE=1` e com IP `unknown`, `options` sem ouvinte; o ouvinte chama `recordStrike` com o hash, o id e o `finishedAt` do evento; `blocked()` reflete o retorno; falha de `recordStrike` registra o `console.error` com hash e id e deixa `blocked()` falso; `console.warn` que lança não muda `blocked()`.

**`conversations.controller.spec.ts`:** repassa `options` a `processMessage`; com `blocked()` verdadeiro, acrescenta `ipBlocked` e `blockMessage`; sem, a resposta é a do serviço sem os campos.

**`ip-block.class.spec.ts` (zona vermelha):** um lote gerado com semente fixa de IPs hostis (IPv4, IPv6, listas em `X-Forwarded-For`, espaços, caracteres invisíveis, textos longos) passa pelo guard e pelo ouvinte com um contador em memória fiel ao SQL da Section 6; para cada um, o hash tem `/^[0-9a-f]{16}$/`, nenhuma linha de log contém o IP, e um IP bloqueado faz 0 incrementos. Controles negativos: a mesma bateria reprova o guard com a checagem do bloqueio depois dos contadores e um log que escreve o IP; e a falha do destino do log (`console.warn` que lança) não muda a resposta nem o strike.

**`usage-limit.db.integration.spec.ts`** (só com `TEST_DATABASE_URL`, como a integração da F02): `bloqueia no 3º strike da janela` (linha `abuse-block` com o `at` do 3º); `ignora strikes fora da janela` (8 dias e 7 dias e 1 hora → `strikes` 1); `libera depois de ABUSE_BLOCK_DAYS e zera a contagem` (bloqueio de 7 dias e 1 minuto → livre, próximo strike conta 1); `a limpeza preserva strikes e bloqueios recentes` (bloqueio de 3 dias e strike de 5 ficam; strike de 8 e contador de 3 dias saem); `strike repetido da mesma conversa não soma`; `encerramentos simultâneos bloqueiam` (3 `recordStrike` simultâneos → uma linha de bloqueio, ao menos um `blocked`).

**`test/app.e2e-spec.ts`:** com o guard real e o serviço de contadores dublado, IP bloqueado recebe 403 com `{ statusCode, message }`; com o serviço de conversas dublado chamando o ouvinte, o 3º strike devolve `ipBlocked` e `blockMessage`.
