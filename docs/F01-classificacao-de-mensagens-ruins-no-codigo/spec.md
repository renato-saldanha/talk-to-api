# Especificação técnica: Classificação de mensagens ruins no código

## 1. Technical Overview

**What:** um módulo puro, `src/conversations/message-classifier.ts`, que classifica cada mensagem do lead como `valid`, `repetition` ou `no_text`. Ele exporta o tipo `MessageClassification`, a função `normalizeMessage(text)` e a função `classifyMessage(content, previousContent?)`. O módulo não acessa banco, LLM, rede nem variáveis de ambiente e não guarda estado entre chamadas.

**Why:** a F02 precisa saber, antes de chamar o agente, se a mensagem é ruim, para que o turno que encerra a conversa faça 0 chamadas ao LLM. Uma função síncrona e determinística toma essa decisão sem custo e pode ser testada só com entradas literais, sem mock de banco nem de LLM. Com a classificação separada da sequência (F02), cada regra é testada isoladamente.

**Scope:**

**Included:**
- Normalização das duas mensagens, nesta ordem: NFC, remoção dos espaços nas pontas, minúsculas, espaços internos repetidos reduzidos a um e remoção da pontuação das pontas (`.`, `,`, `!`, `?`, `…`, `;`, `:`).
- Regra `no_text`: o conteúdo não tem nenhum caractere das classes Unicode de letra (`\p{L}`) nem de número (`\p{N}`).
- Regra `repetition`: o conteúdo normalizado é igual ao conteúdo anterior do lead normalizado.
- Precedência: quando as duas regras valem, a classificação é `no_text`.
- Sem mensagem anterior (`null`, `undefined` ou argumento omitido), a mensagem nunca é repetição.
- Contrato de entrada: o conteúdo novo chega validado pela API (string não vazia, com até 500 caracteres, pelo `CreateMessageDto`). O anterior é o conteúdo da mensagem anterior do lead na mesma conversa, de qualquer etapa.
- Contrato de saída (Provides, usado pela F02): o valor `MessageClassification` devolvido por `classifyMessage`.

**Excluded:**
- Buscar a mensagem anterior do lead no banco e chamar o classificador em `processMessage`: é da F02.
- Sequência de mensagens ruins, limite `ABUSE_BAD_STREAK`, encerramento, despedida e log: são da F02.
- Texto sem sentido (`gibberish`): é da F03.
- README e CHANGELOG: a F02 documenta a regra completa de encerramento. A F01 sozinha não muda nada que o visitante ou o dono vejam.

### PRD Traceability

| Bloco do PRD (F01) | Onde entra nesta spec |
|---|---|
| Provides | Section 1 (contrato de saída) e Section 5 (interface programática) |
| Capabilities: função pura, sem banco nem LLM | Section 1 (What), Section 3 (local, forma e função síncrona) e Section 4 (nenhum import) |
| Capabilities: normalização | Section 1 (Included), Section 3 (pontuação, minúsculas e espaços) e Section 5 (`normalizeMessage`) |
| Capabilities: repetição, sem texto e precedência | Section 1 (Included), Section 2 (diagrama) e Section 3 (ordem das regras e detecção de "sem texto") |
| Capabilities: conteúdo já validado pela API | Section 1 (contrato de entrada) e Section 3 (Assumptions) |
| Experience | Section 2 (consumidor futuro) e Section 1 (Excluded) |

## 2. Architecture Impact

Componentes afetados:
- `src/conversations/message-classifier.ts` (novo): tipo, normalização e classificação.
- `src/conversations/message-classifier.spec.ts` (novo): testes unitários.
- Nenhum arquivo existente muda. Quem passa a chamar o classificador é `src/conversations/conversations.service.ts`, na F02.

```mermaid
graph TD
    A["ConversationsService.processMessage (F02, futuro)"] -.->|"conteúdo novo e anterior do lead"| B["classifyMessage (message-classifier.ts)"]
    B --> C{"Tem letra ou número? (\p{L} ou \p{N})"}
    C -->|não| D["no_text"]
    C -->|sim| E{"Há mensagem anterior?"}
    E -->|não| H["valid"]
    E -->|sim| F["normalizeMessage nas duas mensagens"]
    F --> G{"Iguais?"}
    G -->|sim| I["repetition"]
    G -->|não| H
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Local e forma | Módulo `src/conversations/message-classifier.ts` com funções exportadas, sem `@Injectable` e sem provider no `ConversationsModule` (decisão do dono) | `src/core/message-classifier.ts`; provider Nest injetável | Fica ao lado do único consumidor (`conversations.service.ts`, F02). Um provider obrigaria a mockar o classificador nos testes do serviço, e a função não tem dependência para injetar. Segue o padrão de `src/core/provider-errors.ts`. |
| Tipo de retorno | União de strings `MessageClassification = "valid" \| "repetition" \| "no_text"` (decisão do dono) | `"repetition" \| "no_text" \| null`, com `null` para válida | A F02 compara com `"valid"` em vez de testar `null`. Os dois valores ruins têm os mesmos nomes das regras do log da F02 (`repetition`, `no_text`). |
| Função síncrona | `classifyMessage` e `normalizeMessage` são síncronas e só leem os argumentos | Função assíncrona | Sem E/S, não há o que aguardar. A F02 chama sem `await`, e os testes não precisam de mock nem de timer. |
| Ordem das regras | Testa `no_text` primeiro e só compara quando há letra ou número | Comparar primeiro e testar `no_text` depois | Aplica a precedência do PRD sem caso especial, e a mensagem sem texto nem chega à normalização. |
| Detecção de "sem texto" | Expressão regular com flag `u` que procura ao menos um caractere `\p{L}` ou `\p{N}` no conteúdo original | Lista de emojis e símbolos proibidos | Cobre qualquer alfabeto e qualquer emoji, sem lista para manter. Depende da tabela Unicode do runtime (ver Baseline probes). |
| Pontuação nas pontas | Remove das duas pontas qualquer sequência formada pelos 7 caracteres do PRD (`.` `,` `!` `?` `…` `;` `:`) e por espaço em branco, até restar outro caractere (decisão do dono) | Só a sequência colada à palavra; um caractere por ponta | "35 !", "35!!!" e "...35 ?!" contam como repetição de "35". Emoji, aspas, parênteses e hífen nas pontas continuam na comparação: "35 😀" é diferente de "35". |
| Minúsculas | `toLowerCase()` sem locale | `toLocaleLowerCase("pt-BR")` | O resultado é o mesmo em qualquer servidor. A única diferença prática seria o "İ" turco, que não pesa para o público da demo. |
| Espaços internos | Qualquer sequência de espaço em branco Unicode (classe `\s` com flag `u`, que inclui NBSP e quebra de linha) vira um espaço comum | Só o espaço comum (U+0020) | "35 anos" e "35  anos" valem como "35 anos". Uma quebra de linha no meio da mensagem também vira espaço. |
| Sem mensagem anterior | `previousContent` `null`, `undefined` ou omitido nunca resulta em repetição | Tratar a string vazia como ausência de anterior | Um anterior vazio, que a API não deixa gravar, nunca é igual a um conteúdo com letra ou número, então não precisa de caso especial. |
| Documentação | Sem mudança no README nem no CHANGELOG na F01 | Entrada própria no CHANGELOG | O PRD põe a documentação da regra de encerramento na F02. Uma entrada da F01 sozinha descreveria uma função que nada chama. |

### Baseline probes

| Item | Claim | Command | Observed (copied) | Verdict |
|------|-------|---------|-------------------|---------|
| SVC-ISOLADA-01 (precondição) | O Jest do projeto não tem setup global que carregue banco ou LLM antes dos testes | `node -r ts-node/register/transpile-only probe-f01.js` | `jest setupFiles=undefined setupFilesAfterEnv=undefined globalSetup=undefined` | holds |
| SVC-ISOLADA-01 (precondição) | Um processo Node com o carregador TypeScript do projeto não carrega nenhum módulo de `@prisma`, `@langchain`, `openai` ou `@pinecone-database` antes de importar o classificador | `node -r ts-node/register/transpile-only probe-f01.js` | `modulos de banco/LLM carregados pelo runtime: 0` | holds |
| SVC-ISOLADA-01, SVC-REPETICAO-01 a 06, SVC-SEM-TEXTO-01 a 10, SVC-VALIDA-01 a 11 (valores esperados) | As regras do PRD, com as decisões desta spec, aplicadas pelas primitivas do runtime (`normalize("NFC")`, `toLowerCase`, `\s`, `\p{L}` e `\p{N}` com flag `u`), dão a classificação que cada item do contrato espera para as suas entradas literais | `node -r ts-node/register/transpile-only probe-f01.js` | `node v24.11.1 unicode 16.0` e `casos conferidos: 28/28` | holds (Node 24.11.1) |
| SVC-ISOLADA-02 (valor esperado) | A classificação depende só dos argumentos: `("35", "35")` seguida de `("35", null)` dá `repetition` e depois `valid` | `node -r ts-node/register/transpile-only probe-f01.js` | `SVC-ISOLADA-02 sem estado entre chamadas: true` | holds |
| As quatro linhas acima, no Node 20 do CI | As mesmas afirmações, no Node 20 que o `.github/workflows/ci.yml` usa | `node -r ts-node/register/transpile-only probe-f01.js` (com o Node 20 no PATH) | não executado | unprobed (só o Node 24.11.1 está instalado nesta máquina, e baixar o Node 20 com `npx` não foi autorizado nesta sessão) |

O script da sonda fica na raiz do repositório só enquanto ela roda e não faz parte da entrega.

**`probe-f01.js`**

```js
// probe-f01.js: sonda de base da F01. Aplica as regras do PRD (com as decisões
// da spec) às entradas literais do contrato e confere o ambiente de execução.
// Rodar da raiz do repositório: node -r ts-node/register/transpile-only probe-f01.js
const PATTERN = /[\\/](@prisma|@langchain|openai|@pinecone-database)[\\/]/;
const preloaded = Object.keys(require.cache).filter((k) => PATTERN.test(k));
console.log(`node ${process.version} unicode ${process.versions.unicode}`);
console.log(`modulos de banco/LLM carregados pelo runtime: ${preloaded.length}`);

const jest = require("./jest.config.js");
console.log(
  `jest setupFiles=${jest.setupFiles} setupFilesAfterEnv=${jest.setupFilesAfterEnv} globalSetup=${jest.globalSetup}`,
);

const EDGES = /^[\s.,!?…;:]+|[\s.,!?…;:]+$/gu;
const norm = (t) =>
  t.normalize("NFC").trim().toLowerCase().replace(/\s+/gu, " ").replace(EDGES, "");
const classify = (content, previous) => {
  if (!/[\p{L}\p{N}]/u.test(content)) return "no_text";
  if (previous != null && norm(content) === norm(previous)) return "repetition";
  return "valid";
};

const cases = [
  ["SVC-ISOLADA-01", "35", "35", "repetition"],
  ["SVC-REPETICAO-01", "35", "35", "repetition"],
  ["SVC-REPETICAO-02", "  Renato ", "renato", "repetition"],
  ["SVC-REPETICAO-03", "35!", "35", "repetition"],
  ["SVC-REPETICAO-04", "...35 ?!", "35", "repetition"],
  ["SVC-REPETICAO-05", "35   anos", "35 anos", "repetition"],
  ["SVC-REPETICAO-06", "café", "café", "repetition"],
  ["SVC-SEM-TEXTO-01", "😀", null, "no_text"],
  ["SVC-SEM-TEXTO-02", "👍👍👍", null, "no_text"],
  ["SVC-SEM-TEXTO-03", "(*&%", null, "no_text"],
  ["SVC-SEM-TEXTO-04", "???", null, "no_text"],
  ["SVC-SEM-TEXTO-05", "😀", "35", "no_text"],
  ["SVC-SEM-TEXTO-06", "👍👍👍", "35", "no_text"],
  ["SVC-SEM-TEXTO-07", "(*&%", "35", "no_text"],
  ["SVC-SEM-TEXTO-08", "???", "35", "no_text"],
  ["SVC-SEM-TEXTO-09", "😀", "😀", "no_text"],
  ["SVC-SEM-TEXTO-10", "...", null, "no_text"],
  ["SVC-VALIDA-01", "35 anos", "35", "valid"],
  ["SVC-VALIDA-02", "35", "Renato", "valid"],
  ["SVC-VALIDA-03", "Renato", "Oi", "valid"],
  ["SVC-VALIDA-04", "sim", "35", "valid"],
  ["SVC-VALIDA-05", "Por que precisa da minha idade?", "Renato", "valid"],
  ["SVC-VALIDA-06", "R$ 500 mil", "35", "valid"],
  ["SVC-VALIDA-07", "Renato", null, "valid"],
  ["SVC-VALIDA-08", "35", undefined, "valid"],
  ["SVC-VALIDA-09", "35 😀", "35", "valid"],
  ["SVC-VALIDA-10", "你好", null, "valid"],
  ["SVC-VALIDA-11", "٣٥", null, "valid"],
];

let ok = 0;
for (const [id, content, previous, expected] of cases) {
  const got = classify(content, previous);
  if (got === expected) ok++;
  else console.log(`DIVERGE ${id}: esperado ${expected}, obtido ${got}`);
}
const first = classify("35", "35");
const second = classify("35", null);
const stateless = first === "repetition" && second === "valid";
console.log(`SVC-ISOLADA-02 sem estado entre chamadas: ${stateless}`);
console.log(`casos conferidos: ${ok}/${cases.length}`);
```

Saída completa da execução de 04/12/2026, no Node 24.11.1:

```
node v24.11.1 unicode 16.0
modulos de banco/LLM carregados pelo runtime: 0
jest setupFiles=undefined setupFilesAfterEnv=undefined globalSetup=undefined
SVC-ISOLADA-02 sem estado entre chamadas: true
casos conferidos: 28/28
```

### Assumptions

- Os quality gates do contrato são os 5 do CI, rodados como o CI roda, inclusive `npm run lint` com `--fix` (confirmado pelo dono).
- A F02 escolhe a mensagem anterior do lead. Como a mensagem nova é gravada antes da leitura do histórico, a anterior é a penúltima mensagem com papel `user` da conversa, de qualquer etapa. A F02 passa só o conteúdo (string), ou `null` quando não há anterior.
- O classificador não revalida o conteúdo, porque a API já garante string não vazia com até 500 caracteres. Mesmo assim, a regra define o resultado para `""`: sem letra nem número, então `no_text`.
- Entradas fora dos exemplos do PRD seguem a regra Unicode: o emoji de tecla "1️⃣" contém o dígito "1" e é válido; emoji com tom de pele ou com ZWJ ("👍🏽", "👨‍👩‍👧") é `no_text`; um acento combinante sozinho (U+0301) é `no_text`. Esses três casos não foram sondados.
- A pontuação interna não é removida: "3.5" é diferente de "35", e "R$ 500 mil" mantém o "$".
- A expressão das pontas percorre no máximo 500 caracteres (o limite da API), então o custo de retrocesso é desprezível.
- A sonda de base rodou só no Node 24.11.1 local (Unicode 16.0). O CI usa Node 20, e a mesma sonda não rodou nele. O gate `npm test` no CI vai mostrar se alguma entrada classifica diferente lá.
- A superfície do contrato é só `## Service`: a F01 não tem endpoint nem interface, e o consumidor fora dela é a F02 (PRD Section 8).
- O projeto não tem convenção de fixtures, de seed para testes nem `.env.test`. A F01 não precisa de nenhuma, porque todas as entradas dos itens são literais, e esta spec não cria convenção nova.
- Os nomes dos testes ficam em inglês, como na maioria dos `.spec.ts` do projeto. Os comentários do código ficam em português.

## 4. Component Overview

**Backend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `src/conversations/message-classifier.ts` | New | Classificador puro das mensagens do lead | Exportar o tipo `MessageClassification`; exportar `normalizeMessage`, que aplica os 5 passos da normalização na ordem do PRD; exportar `classifyMessage`, que devolve `no_text`, senão `repetition`, senão `valid` |
| `src/conversations/message-classifier.spec.ts` | New | Testes unitários do classificador | Cobrir a normalização, as duas regras, a precedência, a ausência de anterior, a falta de estado e o isolamento de banco e LLM, sem `jest.mock`, sem `jest.spyOn` e sem alterar `process.env` |

Estrutura interna de `message-classifier.ts`:
- Uma constante com os 7 caracteres de pontuação das pontas definidos no PRD. Ela serve para montar a expressão que remove, das duas pontas, as sequências desses caracteres e de espaço em branco.
- Uma expressão com flag `u` que procura um caractere de letra ou de número.
- Nenhum import: o módulo não depende de Nest, Prisma, LangChain, OpenAI nem Pinecone, e não lê `process.env`.
- Comentários em português explicando a ordem da normalização e por que `no_text` vence a repetição.

**Frontend:** nenhum arquivo muda.

**Database:** nenhuma migration.

## 5. API Contracts

Não se aplica a endpoints: a F01 não cria nem altera rota HTTP. A interface programática que a F02 consome é esta:

| Export | Assinatura | Comportamento |
|--------|-----------|---------------|
| `MessageClassification` | tipo `"valid" \| "repetition" \| "no_text"` | Resultado da classificação |
| `normalizeMessage` | `(text: string) => string` | Aplica NFC, depois `trim`, depois `toLowerCase()`, depois troca cada sequência de espaço em branco por um espaço e, por fim, remove das pontas a pontuação da lista e os espaços |
| `classifyMessage` | `(content: string, previousContent?: string \| null) => MessageClassification` | `"no_text"` se `content` não tem `\p{L}` nem `\p{N}`; senão `"repetition"` se há anterior e as duas mensagens normalizadas são iguais; senão `"valid"` |

Exemplos de `normalizeMessage`:

| Entrada | Saída |
|---------|-------|
| `"  Renato "` | `"renato"` |
| `"...35 ?!"` | `"35"` |
| `"35   anos"` | `"35 anos"` |
| `"café"` | `"café"` |
| `"35 😀"` | `"35 😀"` |
| `"R$ 500 mil"` | `"r$ 500 mil"` |
| `"..."` | `""` |

## 6. Data Model

Não se aplica: a F01 não cria tabela, coluna nem migration. O status `abuse` e o contador da sequência são da F02.

## 7. Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `src/conversations/message-classifier.spec.ts` | Unit | `src/conversations/message-classifier.ts` | 100% de linhas e ramos do módulo (o limiar global do `jest.config.js` é 85%) |

**`describe("normalizeMessage")`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `applies NFC normalization` | `"café"` (e seguido de acento agudo combinante) | resultado igual a `"café"` |
| `trims and lowercases` | `"  Renato "` | `"renato"` |
| `collapses internal whitespace` | `it.each`: `"35   anos"`, `"35 anos"`, `"35\nanos"` | `"35 anos"` em todos |
| `strips listed punctuation and whitespace from both edges` | `it.each`: `"35!"`, `"35!!!"`, `"35 !"`, `"...35 ?!"`, `"35…"`, `"35;"`, `"35:"`, `",35"` | `"35"` em todos |
| `keeps other characters at the edges and punctuation inside` | `it.each`: `"35 😀"`, `"(35)"`, `"R$ 500 mil"`, `"3.5"` | `"35 😀"`, `"(35)"`, `"r$ 500 mil"`, `"3.5"` |
| `returns an empty string for edge punctuation only` | `"..."` | `""` |

**`describe("classifyMessage")`:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `detects repetition after normalization` | `it.each` com os pares `("35", "35")`, `("  Renato ", "renato")`, `("35!", "35")`, `("...35 ?!", "35")`, `("35   anos", "35 anos")`, `("café", "café")` | `"repetition"` em todos |
| `classifies messages without letters or numbers as no_text` | `it.each` com `"😀"`, `"👍👍👍"`, `"(*&%"`, `"???"` e `"..."`, cada um com anterior `null` e com anterior `"35"` | `"no_text"` em todos |
| `prefers no_text when both rules apply` | `("😀", "😀")` e `("...", "...")` | `"no_text"`, não `"repetition"` |
| `accepts reworded and new answers as valid` | `("35 anos", "35")`, `("35", "Renato")`, `("Renato", "Oi")`, `("sim", "35")`, `("Por que precisa da minha idade?", "Renato")`, `("R$ 500 mil", "35")`, `("35 😀", "35")` | `"valid"` em todos |
| `treats a missing previous message as the first message` | `("Renato", null)`, `("35", undefined)` e `classifyMessage("35")` sem o segundo argumento | `"valid"` em todos |
| `accepts letters and numbers from any script` | `"你好"`, `"Привет"` e `"٣٥"`, sem anterior | `"valid"` em todos |
| `keeps no state between calls` | `("35", "35")` e, em seguida, `("35", null)` | `"repetition"` e depois `"valid"` |
| `loads no database or LLM module` | Inicia um processo filho com `process.execPath`, `-r ts-node/register/transpile-only` e um script que carrega o módulo, chama `classifyMessage("35", "35")` e imprime o resultado e a quantidade de entradas de `require.cache` cujo caminho contém `@prisma`, `@langchain`, `openai` ou `@pinecone-database`. O ambiente do filho não tem `DATABASE_URL`, `LLM_API_KEY`, `OPENAI_API_KEY` nem `PINECONE_API_KEY` | a saída contém `repetition` e a contagem `0`; o teste usa timeout de 20 s |

O arquivo de teste não usa `jest.mock` nem `jest.spyOn` e não altera `process.env` do processo do Jest: as entradas são literais.
