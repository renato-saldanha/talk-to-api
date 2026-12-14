# Agente de WhatsApp para Qualificação de Leads

API que faz a pré-triagem de leads de financiamento imobiliário em conversas de WhatsApp. Um agente em LangGraph conversa em linguagem natural, coleta nome, idade e motivo da compra, e decide por busca semântica (RAG com Pinecone) se o lead segue para uma simulação gratuita com um especialista.

[![CI](https://github.com/renato-saldanha/talk-to-api/actions/workflows/ci.yml/badge.svg)](https://github.com/renato-saldanha/talk-to-api/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-20-5FA04E?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-10-E0234E?logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-1C3C3C?logo=langgraph&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker%20Compose-2496ED?logo=docker&logoColor=white)

### [▶ Abrir a demo](https://talk-to-api-pi.vercel.app)

Não precisa de cadastro. Siga o funil e teste os dois desfechos: um motivo forte como "Quero sair do aluguel e ter minha casa própria" leva a **qualified**, e um motivo vago como "Só estou pesquisando preços" leva a **rejected**. Também dá para responder com a data de nascimento no lugar da idade, ou perguntar ao agente por que ele precisa saber a sua idade. A demo usa a OpenAI (`gpt-6-luna` e `text-embedding-3-small`), com limite de mensagens por IP e por dia. Os dados são fictícios: não informe dados pessoais reais.

Uma conversa típica (ilustrativa: as respostas são geradas pelo modelo e mudam a cada execução):

```
Lead:    Oi
Agente:  Olá! Sou a assistente de financiamento imobiliário.
         Como você se chama?
Lead:    Maria. Mas o que você faz exatamente?
Agente:  Prazer, Maria! Faço uma pré-triagem rápida para te
         conectar a um especialista. Quantos anos você tem?
Lead:    Nasci em 15/03/1990
Agente:  Obrigada! Qual o principal motivo para comprar um
         imóvel agora?
Lead:    O dono do apartamento pediu de volta e tenho até
         março pra sair
Agente:  Entendo, Maria, é uma mudança com prazo. Vamos agendar
         uma simulação gratuita com um especialista?
```

Para rodar na sua máquina, veja [Como rodar localmente](#como-rodar-localmente). Para publicar a sua própria demonstração, veja [Deploy na Vercel](#deploy-na-vercel).

---

## Sobre o projeto

Correspondentes de financiamento recebem muitos contatos pelo WhatsApp, e o tempo do especialista que faz a simulação é o recurso mais caro da operação. Este projeto automatiza a triagem. O agente conversa com o lead, coleta os dados com as palavras dele e separa quem tem um motivo concreto para comprar agora (sair do aluguel, casamento, família crescendo) de quem está só pesquisando. Quem se qualifica recebe a oferta de simulação. Quem não se qualifica recebe uma resposta educada e a oferta de conteúdo para depois.

O ponto central foi decidir o que fica com o modelo de linguagem e o que fica com o código. O LLM só faz o que exige linguagem: extrair dados de texto livre e escrever a resposta. Avançar no funil e qualificar o lead são decisões de código determinístico, testáveis sem chamar nenhum provedor. Os detalhes estão em [Decisões técnicas](#decisões-técnicas).

## Funcionalidades

**Conversa**
- Extrai nome, idade e motivo de mensagens livres, inclusive quando o lead manda mais de um dado na mesma mensagem
- Aceita a data de nascimento no lugar da idade e calcula a idade a partir dela
- Responde perguntas do lead no meio do funil ("por que você precisa da minha idade?") antes de pedir o dado de novo, sem repetir cumprimentos
- Qualifica pelo motivo da compra, comparando o significado do texto com uma lista de motivos fortes
- Encerra a conversa por abuso quando o lead manda 3 mensagens ruins seguidas na mesma etapa (repetição ou mensagem sem letras nem números) ou quando fica 6 turnos seguidos sem avançar de etapa, qualquer que seja o conteúdo das mensagens, com uma despedida fixa. O encerramento por mensagens ruins não chama o LLM, e o por turnos sem avanço faz só 1 chamada de chat (a análise)
- Sessão expira após 15 minutos sem atividade. Conversas qualificadas, rejeitadas, expiradas ou encerradas por abuso não aceitam novas mensagens
- Histórico completo de mensagens e variáveis coletadas no PostgreSQL

**API e operação**
- Funciona com a OpenAI ou com o Gemini (plano gratuito), trocando só variáveis de ambiente
- Modo demonstração para deploy público: limite por IP (por minuto e por dia), limite diário global, mensagens de até 500 caracteres e bloqueio do IP por 7 dias depois de 3 conversas encerradas por abuso
- Falta de crédito ou limite de gasto no provedor e chave ausente viram `503`, e o rate limit vira `429`, sempre com mensagem em português, nunca um erro genérico ou um lead rejeitado por engano
- Endpoint de status com etapa do funil e dados coletados, e health check que testa PostgreSQL e Pinecone
- Interface web de teste que simula o WhatsApp, mostra status, etapa e variáveis, e abre uma conversa nova com um clique

## Destaques técnicos

- **Grafo de estados com responsabilidades separadas.** Cinco nós em LangGraph, e só dois chamam o LLM (extração e resposta). As transições do funil são funções puras sobre o estado, e a qualificação é um score numérico de similaridade.
- **Falha não vira rejeição.** Há dois tipos de falha, tratados de forma diferente. Erro do provedor (falta de crédito, rate limit, chave inválida) sobe até o controller e vira `503` ou `429`. Um erro que não é do provedor vira `500` com uma mensagem genérica, sem o texto do erro, e o log registra só a classe, o status e o código. Qualquer outra falha na análise do motivo deixa `qualified` em aberto, mantém o motivo salvo e pede ao lead uma nova mensagem, e o grafo encerra o turno em vez de entrar em loop. Antes dessas correções, um índice com dimensão errada ou uma cota esgotada reprovavam o lead.
- **Provedor de LLM trocável sem mudar código.** OpenAI por padrão. O Gemini entra pela API compatível com a OpenAI, configurando `OPENAI_BASE_URL`, os modelos e `EMBEDDING_DIMENSIONS`. Tudo fica centralizado em [llm-config.ts](src/core/llm-config.ts), que também remove as penalidades que o Gemini recusa com `400` e limita as tentativas a uma, para a requisição não travar quando a cota acaba.
- **Limites de uso sem estado em memória.** Na Vercel, as instâncias não compartilham memória. Os contadores ficam na tabela `usage_counters` do PostgreSQL e são incrementados de forma atômica (`INSERT ... ON CONFLICT ... RETURNING`). O bloqueio do IP é checado antes de qualquer contador e os limites por IP antes do global, para que requisições bloqueadas não consumam a cota de todos, e o IP é gravado como hash SHA-256, não em texto.
- **Seed do Pinecone idempotente e autocorretivo.** O seed cria o índice se ele não existir (dimensão de `EMBEDDING_DIMENSIONS`, cosseno, serverless), compara os motivos gravados com a lista do código, regrava só se houver diferença e apaga os que sobraram quando a lista encolhe. Um índice existente com dimensão incompatível interrompe o seed com a causa explícita no log.
- **Sobe com um comando.** Com Docker, o `entrypoint.sh` espera o PostgreSQL, valida as variáveis, aplica as migrations (com retry), popula o Pinecone e inicia a API. Na Vercel, a aplicação sobe mesmo sem as chaves dos provedores: `GET /health` responde e a rota de mensagens devolve `503` explicando o que falta.
- **Testes e CI/CD.** 502 testes unitários e de integração (18 deles contra um PostgreSQL real) e 10 testes e2e (Jest + Supertest), com cobertura de mais de 95% das linhas e dos branches. O GitHub Actions roda lint, Prettier, build e testes a cada push, com um PostgreSQL descartável para os testes de integração. Na `main`, o CD publica a imagem Docker no GitHub Container Registry.

## Stack

| Camada | Tecnologias |
|---|---|
| Backend | Node.js 20, NestJS 10, TypeScript 5, class-validator |
| Agente | LangGraph, LangChain, OpenAI `gpt-4o-mini` ou Gemini via API compatível |
| RAG | Embeddings OpenAI `text-embedding-3-small` ou Gemini `gemini-embedding-001`, Pinecone serverless |
| Banco | PostgreSQL 16, Prisma 5 |
| Interface de teste | HTML, CSS e JavaScript puros |
| Testes | Jest, ts-jest, Supertest |
| Infra | Docker Compose e nginx (local), Vercel e Neon (demonstração), GitHub Actions (CI e CD para o GHCR) |

## Arquitetura

```mermaid
flowchart LR
    L([Lead]) --> UI[Interface de teste<br/>nginx local ou a própria API na Vercel]
    UI -->|POST /conversations/:phone/messages| API[API NestJS]
    API --> DB[(PostgreSQL<br/>conversas, mensagens e contadores)]
    API --> AG{{Grafo LangGraph}}
    AG -->|extração e resposta| LLM[OpenAI ou Gemini<br/>chat]
    AG -->|qualificação| RAG[RagService]
    RAG --> EMB[OpenAI ou Gemini<br/>embeddings]
    RAG --> PC[(Pinecone<br/>motivos fortes)]
```

Cada mensagem do lead percorre o grafo uma vez:

```mermaid
flowchart TD
    IN([mensagem do lead]) --> A[analyze<br/>LLM extrai nome, idade e motivo]
    A --> D[detect<br/>define a etapa a partir do estado]
    D --> V[validate<br/>avança a etapa se o dado chegou]
    V -->|motivo recebido| Q[queryPinecone<br/>similaridade com os motivos fortes]
    V -->|"etapa igual à inicial e 6º turno sem avanço"| X[abuseClose<br/>encerra sem gerar resposta]
    V -->|demais casos| G[generate<br/>LLM escreve a resposta da etapa]
    Q -->|score calculado| D
    Q -->|falha técnica| F([fim do turno com aviso ao lead])
    X --> E([fim sem resposta])
    G --> OUT([resposta])
```

O caminho de uma requisição pela API:

```
POST /conversations/:phoneNumber/messages
  → MessageProtectionGuard                  exige as chaves; com DEMO_MODE=1, recusa o IP bloqueado (403) e aplica os limites de uso
  → ValidationPipe                          content obrigatório, até 500 caracteres
  → ConversationsController
    → ConversationsService.processMessage()
      → ConversationService.findOrCreateConversation()   cria a conversa ou marca como expirada
      → recusa conversa expirada (410) ou encerrada (409: qualified, rejected ou abuse)
      → grava a mensagem do lead e carrega o histórico
      → classifica a mensagem (repetição, sem texto ou válida) e, se ela completa a sequência de mensagens ruins, encerra com status abuse e despedida fixa, sem chamar o agente
      → LangGraphAgentService.processMessage()           roda o grafo; no 6º turno seguido sem avanço de etapa ele decide encerrar, depois de 1 chamada (a análise) e sem gerar resposta
      → se o grafo decidiu encerrar, encerra com status abuse e despedida fixa, sem gravar os dados extraídos no turno
      → atualiza variáveis, etapa, status, a sequência e o contador de turnos sem avanço  qualified e rejected encerram a conversa
      → grava a resposta do agente
    ← resposta + estado atual da conversa
  ✗ erro do provedor → 503 (sem crédito ou chave) ou 429 (rate limit); outro erro → 500 genérico
```

Padrões usados:

- **Estado com reducers "último valor não nulo vence":** cada canal do grafo mantém o valor anterior quando um nó devolve `null`. Um dado coletado numa mensagem não se perde quando a mensagem seguinte não o repete.
- **Nós como funções:** cada nó recebe o estado e devolve só o que mudou. O `RagService` é injetado na fábrica do grafo, então os testes trocam a busca vetorial por um mock sem tocar nos nós.
- **Duas camadas de serviço:** `conversations/` orquestra o fluxo HTTP e `services/` cuida de persistência, sessão, limites de uso e RAG.
- **Tradução de erros num único lugar:** [provider-errors.ts](src/core/provider-errors.ts) converte as falhas de OpenAI, Gemini e Pinecone em `HttpException`. Os nós do grafo só decidem se repassam o erro ou se tratam a falha localmente.

## Decisões técnicas

### O LLM extrai e escreve, o código decide

A forma mais rápida de montar um agente como esse é um único prompt: "colete nome, idade e motivo e diga se o lead está qualificado". Funciona na demonstração, mas a decisão fica escondida dentro do modelo. Não dá para testar sem chamar a API, não dá para explicar ao especialista por que um lead foi rejeitado, e trocar de modelo (de `gpt-4o-mini` para o Gemini, por exemplo) pode mudar a regra de negócio sem ninguém perceber.

Aqui o trabalho é dividido:

| Responsabilidade | Quem faz | Como |
|---|---|---|
| Extrair nome, idade e motivo do texto livre | LLM | Prompt que exige JSON. A idade só é aceita se for inteira e plausível. O motivo é copiado com as palavras do lead, mesmo que vago, sem o modelo avaliar se é bom |
| Decidir a etapa do funil | Código | `detect` e `validate`, funções puras sobre o estado |
| Qualificar o lead | Código + embeddings | Similaridade de cosseno com os motivos fortes, comparada a um limiar |
| Escrever a resposta | LLM | Um prompt por etapa, com o histórico e regras de conversa |

O resultado é que toda decisão tem um motivo verificável (um score), o funil inteiro é testado com o LLM mockado e trocar de modelo de chat não muda nenhuma regra de negócio.

### O limiar de qualificação

O lead é qualificado quando a similaridade entre o motivo dele e o motivo forte mais próximo chega a `RAG_QUALIFIED_SCORE_THRESHOLD`. Para escolher o valor, montei um gabarito com 18 casos em [threshold-eval-cases.ts](src/scripts/threshold-eval-cases.ts): dez motivos fortes escritos com outras palavras (dois para cada motivo cadastrado) e oito motivos fracos.

| Embedding | Motivos fortes | Motivos fracos | Acertos com 0,51 |
|---|---|---|---|
| `text-embedding-3-small` (OpenAI) | 0,611 a 0,860 | 0,306 a 0,412 | 18/18 |

O valor inicial era 0,75, que rejeitaria sete das dez paráfrases legítimas. Depois ficou em 0,6, que também acerta os 18 casos, mas a apenas 0,011 do motivo forte com score mais baixo. O padrão agora é 0,51, o meio do intervalo vazio entre os dois grupos, com folga de cerca de 0,1 para cada lado.

O limiar depende do modelo de embedding. Com os embeddings do Gemini a escala muda: quando a demo usava o Gemini, o limiar 0,6 qualificou "Só estou pesquisando preços". Por isso a demo passou a usar os embeddings da OpenAI, medidos acima. Ao trocar de modelo ou de dimensão, meça de novo:

```bash
npm run eval:threshold                              # usa o .env
ENV_FILE=.env.gemini.local npm run eval:threshold   # outro provedor, em outro arquivo
```

O script calcula a similaridade de cosseno com o motivo forte mais próximo, a mesma conta que o Pinecone faz, então precisa só da chave do provedor de embeddings.

### Proteção contra abuso

Cada mensagem custa duas chamadas de chat com o histórico inteiro, e o limite por minuto não pega quem repete devagar. No caso registrado, uma única conversa gastou 16 chamadas repetindo "35". A regra por etapa, e não por minuto, deixa o ritmo de fora.

Três casos contam como mensagem ruim, decididos por [message-classifier.ts](src/conversations/message-classifier.ts) sem banco nem LLM: repetição da mensagem anterior do lead, mensagem sem letras nem números (só emoji ou símbolos) e texto sem sentido (este último ainda não é detectado). Mensagem fora do assunto, ofensa ou pergunta parecida mas não idêntica não conta. A mensagem anterior de referência é a última do lead que tem letra ou número, então "35", "😀", "35" encerra do mesmo jeito que três "35".

- **A sequência conta só mensagens ruins seguidas.** Cada mensagem ruim soma 1; uma mensagem válida ou uma etapa do funil que avançou no turno zera. A sequência fica na coluna `badStreak` da conversa, com incremento atômico no banco, porque na Vercel as instâncias não compartilham memória.
- **A 3ª mensagem ruim seguida encerra a conversa** (`ABUSE_BAD_STREAK`, padrão 3). A decisão é do código e acontece antes do agente: o turno que encerra faz 0 chamadas ao LLM. No caso registrado, são 4 chamadas de chat na fase de abuso em vez de 16.
- **O 6º turno seguido sem avanço de etapa também encerra a conversa** (`ABUSE_NO_PROGRESS_TURNS`, padrão 6), qualquer que seja o conteúdo das mensagens: "oi", "tudo bem?" e "me conta uma piada" intercalados com mensagens válidas, que a sequência acima zera, não escapam mais. O contador fica na coluna `noProgressTurns`, é separado da sequência e soma 1 em todo turno que termina sem erro e sem avanço de etapa (inclusive quando a análise falha por motivo que não é do provedor); o avanço zera. Quem decide é o grafo, depois da análise e da validação: o turno que encerra faz 1 chamada de chat (a análise), sem a geração da resposta, e o nome, a idade ou o motivo extraídos nesse turno não são gravados. Turno que vai ao Pinecone nunca é encerrado pelo contador, e quando a consulta ao Pinecone falha o contador não soma nem zera.
- **A despedida é fixa**, sem LLM. Status `abuse`, `finishedAt`, `lastActivity` e a despedida no histórico são gravados numa transação, e a resposta é `200` no formato das demais.
- **Cada conversa encerrada por abuso soma 1 strike no IP e o 3º em 7 dias bloqueia o IP por 7 dias** (`ABUSE_STRIKES_TO_BLOCK`, padrão 3, e `ABUSE_BLOCK_DAYS`, padrão 7). Recarregar a página gera um telefone novo e zera a regra por conversa, então o strike fica no IP, gravado como hash SHA-256 de 16 caracteres na tabela `usage_counters`, sem migration. O strike não depende da regra que encerrou a conversa. O bloqueio dura `ABUSE_BLOCK_DAYS` dias contados do strike que completou o limite; depois dele, os strikes anteriores deixam de contar. A resposta do encerramento que bloqueou traz `ipBlocked: true` e `blockMessage`; nos envios seguintes o guard responde `403` com a mesma mensagem, antes de qualquer contador e sem chegar ao serviço, então o IP bloqueado não gasta a cota por IP nem a global. A limpeza diária preserva strikes e bloqueios com menos de `ABUSE_BLOCK_DAYS` dias. Só vale com `DEMO_MODE=1` e com IP identificado: sem IP (`unknown`), a conversa encerra e nenhum strike é registrado.
- **Mensagem de bloqueio única.** O mesmo texto vai na resposta do 3º strike e no `403`. Com `CONTACT_EMAIL` definido, ele inclui a linha "Se acha que foi um engano, fale comigo em ..."; sem a variável, a linha some e o resto fica igual. O endereço vem só do ambiente (Vercel), nunca do repositório.
- **Desbloqueio manual.** Para liberar um IP antes do prazo, calcule o hash e apague os registros dele (o IP em texto nunca é gravado):

  ```bash
  printf %s '<ip>' | sha256sum | cut -c1-16
  ```

  ```sql
  DELETE FROM usage_counters WHERE key = 'abuse-block:<hash>' OR key LIKE 'abuse-strike:<hash>:%';
  ```

- **Depois do encerramento**, nova mensagem recebe `409`, sem ser gravada e sem chamar o LLM; a inatividade não altera uma conversa `abuse`.
- **Turno com erro não mexe na sequência nem no contador de turnos sem avanço.** Os dois só são gravados quando o turno termina sem erro. Falha do banco ao encerrar responde `500` sem chamar o LLM, e a próxima mensagem ruim encerra.
- **O log não leva conteúdo.** Um `console.warn` por encerramento, com o id da conversa, a etapa, a regra e o tamanho da sequência (`turns=<n>` no lugar de `streak=<n>` no encerramento por turnos sem avanço), e outro por strike e por bloqueio, só com o hash do IP, o número de strikes e o id da conversa.
- O encerramento por conversa vale com ou sem `DEMO_MODE`; os strikes e o bloqueio por IP, só com `DEMO_MODE=1`.

## Como rodar localmente

Pré-requisitos: Docker, uma chave da OpenAI (ou do Gemini, gratuita; veja [Usar o Gemini](#usar-o-gemini-plano-gratuito)) e uma chave do Pinecone (o plano gratuito basta).

```bash
cp .env.example .env    # preencha LLM_API_KEY e PINECONE_API_KEY
docker compose up --build
```

- Interface de teste: http://localhost:3000
- API: http://localhost:8000

Na primeira subida, a API aplica as migrations, cria o índice no Pinecone se ele não existir e grava os motivos fortes. Não há nenhum passo manual.

Pela interface, siga o funil e teste os dois desfechos: um motivo forte como "Quero sair do aluguel e ter minha casa própria" leva a **qualified**, e um motivo vago como "Só estou pesquisando preços" leva a **rejected**. A interface gera um número de telefone fictício a cada carregamento, e o botão **Nova conversa** gera outro, para não cair numa conversa já encerrada. Mais detalhes em [frontend/README.md](frontend/README.md).

Pelo terminal:

```bash
curl -X POST http://localhost:8000/conversations/5511999999999/messages \
  -H "Content-Type: application/json" \
  -d '{"content": "Oi, meu nome é Maria"}'
```

Para ver os logs da API: `docker compose logs -f api`. Para voltar o banco ao estado inicial: `docker compose down -v && docker compose up --build`.

<details>
<summary><strong>Endpoints</strong></summary>

#### `POST /conversations/:phoneNumber/messages`

Processa uma mensagem do lead e devolve a resposta do agente. Responde `200` em todo turno processado, inclusive no encerramento por abuso, em que `content` é a despedida fixa e `conversation.status` é `abuse`.

```json
// requisição
{ "content": "Olá, meu nome é Maria" }

// resposta
{
  "type": "text",
  "content": "Prazer, Maria! Quantos anos você tem?",
  "conversation": {
    "phoneNumber": "5511999999999",
    "status": "active",
    "funnelStep": "collect_age",
    "variables": { "name": "Maria" }
  }
}
```

| Código | Quando |
|---|---|
| `400` | Body inválido ou mensagem com mais de 500 caracteres |
| `403` | Com `DEMO_MODE=1`, IP bloqueado por abuso: a mensagem de bloqueio, sem contar nos limites e sem chamar o LLM |
| `409` | Conversa já encerrada (`qualified`, `rejected` ou `abuse`) |
| `410` | Conversa expirada por inatividade |
| `429` | Rate limit do provedor de IA ou, com `DEMO_MODE=1`, limite por IP atingido |
| `500` | Falha interna no turno, com mensagem genérica |
| `503` | Provedor de IA sem crédito ou com limite de gasto atingido, chave de um provedor ausente ou inválida ou, com `DEMO_MODE=1`, limite diário global atingido |

#### `GET /conversations/:phoneNumber/status`

Status atual da conversa. Responde 404 se o número ainda não tiver conversa.

```json
{
  "phoneNumber": "5511999999999",
  "status": "active",
  "funnelStep": "collect_purchase_reason",
  "variables": { "name": "Maria", "age": 35 }
}
```

#### `GET /health`

```json
{ "status": "ok", "database": "connected", "pinecone": "connected" }
```

Se o PostgreSQL ou o Pinecone estiverem fora, `status` vira `"error"` e o campo correspondente, `"disconnected"`.

</details>

<details>
<summary><strong>Variáveis de ambiente</strong></summary>

Todas estão em [.env.example](.env.example). Com Docker Compose, só `LLM_API_KEY` e `PINECONE_API_KEY` precisam ser preenchidas, porque as demais têm padrão no [docker-compose.yml](docker-compose.yml).

| Variável | Descrição |
|---|---|
| `DATABASE_URL` | Conexão com o PostgreSQL (`postgresql://...`). O Compose já aponta para o serviço dele |
| `LLM_API_KEY` | Chave do provedor de LLM, OpenAI (`sk-...`) ou Gemini. Alias aceito: `OPENAI_API_KEY` |
| `OPENAI_BASE_URL` | Endpoint compatível com a API da OpenAI. Vazio usa a OpenAI. Alias: `LLM_BASE_URL` |
| `OPENAI_MODEL` | Modelo de chat. Padrão `gpt-4o-mini` |
| `OPENAI_TEMPERATURE` | Temperature para todos os nós. Vazio usa 0,7 na extração e 0,8 na resposta. Modelos de raciocínio só aceitam `1` |
| `OPENAI_EMBEDDING_MODEL` | Modelo de embedding. Padrão `text-embedding-3-small` |
| `EMBEDDING_DIMENSIONS` | Dimensão dos embeddings e do índice Pinecone. Padrão `1536` |
| `PINECONE_API_KEY` | Chave do Pinecone (`pcsk_...`) |
| `PINECONE_INDEX_NAME` | Nome do índice. Se não existir, o seed cria |
| `PINECONE_ENVIRONMENT` | `gcp-starter` (plano gratuito) cria o índice em `aws/us-east-1` |
| `RAG_QUALIFIED_SCORE_THRESHOLD` | Score mínimo para qualificar. Padrão `0.51`, calibrado para `text-embedding-3-small` |
| `SESSION_EXPIRY_MINUTES` | Minutos sem atividade até a sessão expirar. Padrão `15` |
| `SKIP_PINECONE_SEED` | `1` pula o seed na subida com Docker |
| `SEED_PINECONE_ON_BUILD` | `1` roda o seed durante o build na Vercel |
| `DEMO_MODE` | `1` liga os limites de uso da demonstração pública |
| `RATE_LIMIT_IP_PER_MINUTE` / `RATE_LIMIT_IP_PER_DAY` / `RATE_LIMIT_DAILY_TOTAL` | Limites do modo demonstração. Padrões `6`, `60` e `300` |
| `ABUSE_BAD_STREAK` | Mensagens ruins seguidas que encerram a conversa por abuso. Padrão `3`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
| `ABUSE_NO_PROGRESS_TURNS` | Turnos seguidos sem avanço de etapa que encerram a conversa por abuso. Padrão `6`; valor não inteiro ou menor que 1 cai no padrão. Vale com ou sem `DEMO_MODE` |
| `ABUSE_STRIKES_TO_BLOCK` / `ABUSE_BLOCK_DAYS` | Strikes (conversas encerradas por abuso) que bloqueiam o IP e duração do bloqueio, que também é a janela dos strikes. Padrões `3` e `7`; valor não inteiro ou menor que 1 cai no padrão. Só valem com `DEMO_MODE=1` |
| `CONTACT_EMAIL` | Email de contato na mensagem de bloqueio. Sem padrão: sem a variável, a linha de contato some. Fica só nas variáveis do ambiente, nunca no repositório |
| `FRONTEND_URL` | Origem liberada no CORS. Padrão `http://localhost:3000` |
| `PORT` | Porta da API. Padrão `8000` |

</details>

<details>
<summary><strong id="usar-o-gemini-plano-gratuito">Usar o Gemini (plano gratuito)</strong></summary>

A API do Gemini compatível com a OpenAI aceita chat completions e embeddings, então basta configurar o `.env` (ou as variáveis do ambiente). O código não muda, e os padrões continuam sendo da OpenAI.

```env
LLM_API_KEY=<chave do Google AI Studio>
OPENAI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
OPENAI_MODEL=gemini-3.5-flash-lite
OPENAI_EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768
```

- Crie a chave em https://aistudio.google.com/apikey (não exige cartão). Os modelos acima têm camada gratuita, com limites por minuto e por dia aplicados por projeto e visíveis no AI Studio. Se a cota estourar, a API responde `429` com mensagem em português.
- Alternativas gratuitas de chat: `gemini-3.1-flash-lite` e `gemini-3.8-flash`. Para embeddings também existe `gemini-embedding-2`.
- `gemini-embedding-001` gera 3072 dimensões por padrão e aceita de 128 a 3072 (recomendados: 768, 1536 e 3072). `EMBEDDING_DIMENSIONS` é enviado como `dimensions` nas chamadas de embeddings e define a dimensão do índice criado pelo seed.
- Embeddings de modelos diferentes não são comparáveis. Ao trocar de provedor ou de dimensão, use outro `PINECONE_INDEX_NAME` (ou apague o índice) e rode o seed de novo. Meça também o limiar de qualificação, porque a escala das similaridades muda entre modelos.

</details>

<details>
<summary><strong id="deploy-na-vercel">Deploy na Vercel</strong></summary>

A demonstração roda no plano gratuito da Vercel como uma Vercel Function NestJS, com PostgreSQL da Neon e a interface de teste servida pela própria API na mesma origem (sem CORS).

1. `vercel link` e `vercel integration add neon --billing-plan free_v3` (provisiona `DATABASE_URL` e `DATABASE_URL_UNPOOLED`).
2. Aplique as migrations da sua máquina, usando a conexão direta:
   ```bash
   vercel env pull .env.production.local --environment=production
   DATABASE_URL="<valor de DATABASE_URL_UNPOOLED>" npx prisma migrate deploy
   ```
3. Cadastre as variáveis (`vercel env add NOME production`): `LLM_API_KEY`, `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_ENVIRONMENT=aws-us-east-1` (o plano Starter do Pinecone só cria índices serverless na AWS us-east-1), `DEMO_MODE=1` e, para o Gemini, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `OPENAI_EMBEDDING_MODEL` e `EMBEDDING_DIMENSIONS`. Com o Gemini, meça o limiar com `npm run eval:threshold` e defina `RAG_QUALIFIED_SCORE_THRESHOLD`: o padrão 0,51 foi calibrado para os embeddings da OpenAI e, com o Gemini, deixa passar motivos fracos.
4. Popule o Pinecone. Na Vercel não há entrypoint. O caminho mais simples é definir `SEED_PINECONE_ON_BUILD=1`, para o seed rodar no build. Rodar `npm run seed:pinecone` localmente também funciona, mas exige as chaves no seu `.env`: variáveis marcadas como sensíveis na Vercel não voltam no `vercel env pull`.
5. Publique. Para conferir antes, use `vercel deploy --prod --skip-domain`, teste a URL gerada e promova com `vercel promote <url>`. Sem essa conferência, basta `vercel deploy --prod`.
6. Deploy automático (opcional): ligue o projeto ao repositório com `vercel git connect` ou em **Settings → Git** no painel. A partir daí, cada merge no `main` publica em produção. O build não aplica migrations: quando um PR trouxer migration nova, aplique-a na Neon (passo 2) **antes** do merge.

Roteiro de teste da conversa completa (troque `URL` pela URL do deploy):

```bash
URL=https://<seu-projeto>.vercel.app; P=5511900000042
msg() { curl -s -X POST "$URL/conversations/$P/messages" -H 'content-type: application/json' -d "{\"content\":\"$1\"}"; echo; }
msg "Oi"                                                     # pede o nome
msg "Meu nome é Maria Silva"                                 # pede a idade
msg "Tenho 35 anos"                                          # pede o motivo
msg "Quero sair do aluguel e ter minha casa própria"         # motivo forte: qualified
curl -s "$URL/conversations/$P/status"; echo
```

Para ver o caminho `rejected`, use outro número e o motivo "Só estou pesquisando preços". Fora de `localhost`, a interface exibe a faixa "Modo demonstração".

</details>

<details>
<summary><strong>Desenvolvimento sem Docker</strong></summary>

Precisa de Node.js 20 e de um PostgreSQL acessível (dá para subir só o banco com `docker compose up postgres`).

```bash
npm install
npx prisma generate
npx prisma migrate dev
npm run seed:pinecone
npm run start:dev
```

</details>

## O funil

| Etapa | O que o agente pede | Avança quando |
|---|---|---|
| `collect_name` | O nome | O nome é extraído da mensagem |
| `collect_age` | A idade, que define o prazo máximo do financiamento | Chega uma idade inteira entre 1 e 119 anos, ou uma data de nascimento |
| `collect_purchase_reason` | O motivo para comprar agora | O motivo é extraído e comparado aos motivos fortes |
| `qualified` | Oferece a simulação gratuita | Score ≥ 0,51. A conversa é encerrada |
| `rejected` | Oferece conteúdo sobre financiamento | Score < 0,51. A conversa é encerrada |

O status da conversa vai de `active` para `qualified`, `rejected`, `expired` ou `abuse` (encerrada por mensagens ruins seguidas ou por turnos seguidos sem avanço de etapa, com a etapa em que estava preservada). A expiração é verificada sempre que a conversa é acessada, comparando `lastActivity` com `SESSION_EXPIRY_MINUTES`.

**Motivos fortes cadastrados** (em [pinecone-seed.service.ts](src/services/pinecone-seed.service.ts)):

- "Quero sair do aluguel e ter minha casa própria"
- "Vou me casar e precisamos de um lugar para morar"
- "Minha família está crescendo e o apartamento ficou pequeno"
- "O proprietário pediu o imóvel e preciso me mudar em poucos meses"
- "Fui transferido a trabalho e vou me mudar de cidade"

Ao mudar essa lista, o próximo seed regrava o índice sozinho.

## Testes

```bash
npm test              # 502 testes unitários e de integração (18 pulam sem TEST_DATABASE_URL)
npm run test:cov      # mesmos testes, com cobertura mínima de 85%
npm run test:e2e      # 10 testes e2e da camada HTTP
npm run lint && npm run format:check
```

Nenhum teste chama a OpenAI, o Gemini ou o Pinecone: os clientes externos são mockados. Os testes cobrem cada nó do grafo, o grafo completo com o RAG aprovando e falhando, a tradução de erros dos provedores, os limites do modo demonstração, o seed do Pinecone (índice desatualizado, lista que encolheu, dimensão incompatível), a validação de ambiente, o `entrypoint.sh` e as migrations. Os testes e2e sobem o módulo NestJS completo com os serviços mockados e verificam validação de entrada (400), conversa encerrada (409) e o formato das respostas.

O encerramento por abuso tem ainda um teste de classe ([abuse-sequence.class.spec.ts](src/conversations/abuse-sequence.class.spec.ts)): um lote de conversas gerado com semente fixa, com entradas hostis (grafias diferentes da mesma mensagem, emoji, dígitos de outros alfabetos, caracteres invisíveis), é comparado a um modelo de referência escrito a partir do PRD, e a mesma bateria precisa reprovar o serviço com a guarda desligada e com o limite deslocado em 1. O encerramento por turnos sem avanço tem o seu ([no-progress.class.spec.ts](src/conversations/no-progress.class.spec.ts)): o lote passa pelo serviço e pelo grafo reais, só com o modelo de chat, o RAG e a persistência trocados, e a bateria precisa reprovar o contador ignorado, o limite deslocado em 1 e a falha do Pinecone contando como turno sem avanço.

O bloqueio por IP tem o seu teste de classe ([ip-block.class.spec.ts](src/conversations/ip-block.class.spec.ts)): um lote de IPs hostis (IPv4, IPv6, listas em `X-Forwarded-For`, espaços, caracteres invisíveis, textos longos) gerado com semente fixa passa pelo guard e pelo ouvinte do strike, e a bateria confere o hash de 16 caracteres, a ausência do IP em qualquer linha de log e 0 incrementos de contador para IP bloqueado. A mesma bateria precisa reprovar com o bloqueio checado depois dos contadores e com um log que escreve o IP.

Os testes de integração com banco ([conversations.db.integration.spec.ts](test/integration/conversations.db.integration.spec.ts) e [usage-limit.db.integration.spec.ts](test/integration/usage-limit.db.integration.spec.ts)) rodam contra um PostgreSQL real a transação do encerramento (inclusive o contador de turnos sem avanço gravado no limite), o encerramento único quando duas mensagens ou dois turnos simultâneos completam a sequência ou o contador, o incremento atômico, a janela de strikes, o bloqueio, a limpeza que preserva strikes e bloqueios e os encerramentos simultâneos do mesmo IP. Eles só rodam com `TEST_DATABASE_URL`; sem ela, são pulados e o motivo aparece na saída. O teste aplica as migrations sozinho, aceita só banco local (`localhost` ou `127.0.0.1`) e apaga apenas as conversas que criou. Para rodá-los localmente:

```bash
docker run -d --rm --name talk-to-api-test-pg -e POSTGRES_USER=user -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=talk_to_api_test -p 55433:5432 postgres:16-alpine
TEST_DATABASE_URL=postgresql://user:password@localhost:55433/talk_to_api_test npm test
docker stop talk-to-api-test-pg
```

Cobertura atual (sem `TEST_DATABASE_URL`): 96,5% das linhas, 95,7% dos statements, 95,4% dos branches e 100% das funções.

O CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) roda lint, Prettier, build, testes unitários e de integração (com um PostgreSQL 16 descartável) e e2e em pushes e pull requests para a `main`. O CD ([.github/workflows/cd.yml](.github/workflows/cd.yml)) gera a imagem Docker e publica no `ghcr.io` a cada push na `main` e a cada tag `v*`.

## Estrutura do projeto

```
src/
├── agents/
│   ├── graph/
│   │   ├── funnel-graph.ts     # Montagem do grafo e das arestas condicionais
│   │   └── nodes/              # analyze, detect, validate, query-pinecone, abuse-close, generate
│   ├── state/                  # Formato do estado da conversa
│   └── langgraph-agent.service.ts
├── conversations/              # Controller, guard de proteção da rota, orquestração e DTOs
├── services/                   # Persistência, sessão, limites de uso, RAG e seed do Pinecone
├── core/                       # Prisma, validação de ambiente, configuração do LLM, erros dos provedores
├── health/                     # Health check
├── scripts/                    # seed-pinecone (entrypoint, npm run seed:pinecone ou build na Vercel) e avaliação do limiar
└── main.ts                     # Boot; serve frontend/ quando a pasta existe

prisma/                         # Schema e migrations
test/                           # e2e e integração (entrypoint e PostgreSQL real)
frontend/                       # Interface de teste (HTML, CSS, JS)
nginx/                          # Configuração do nginx que serve a interface no Docker
entrypoint.sh                   # Espera o banco, migra, faz o seed e sobe a API
docker-compose.yml              # PostgreSQL + API + interface
vercel.json                     # Deploy da API como Vercel Function
```

## Limitações conhecidas e próximos passos

- **Ainda não há integração real com o WhatsApp.** A API recebe cada mensagem por REST, identificada pelo telefone, e a interface de teste faz o papel do WhatsApp. O próximo passo é um webhook da WhatsApp Cloud API chamando o mesmo serviço.
- **Uma conversa encerrada não recomeça.** O telefone é único na tabela de conversas, e depois de `qualified`, `rejected`, `expired` ou `abuse` novas mensagens são recusadas. A interface contorna gerando outro número. O certo seria abrir uma nova conversa para o mesmo número.
- **A idade é coletada, mas não entra na decisão.** Hoje só o motivo qualifica. O passo natural é calcular o prazo máximo do financiamento a partir da idade e repassar ao especialista.
- **A qualificação compara com apenas cinco exemplos.** A busca usa o vizinho mais próximo (`topK: 1`). Um motivo legítimo que não se pareça com nenhum dos cinco fica abaixo do limiar. Ampliar a lista ou cadastrar também exemplos de motivos fracos deixaria a classificação mais robusta.
- **A sequência de mensagens ruins só conta mensagens ruins seguidas na mesma etapa.** As mensagens ruins não somam entre etapas, e uma mensagem válida zera a sequência; quem alterna mensagens válidas e ruins sem avançar é pego pelo contador de turnos sem avanço, no 6º turno seguido. O contador não olha o conteúdo: um lead que fica 6 turnos conversando fora do assunto na mesma etapa é encerrado. A interface de teste mostra "Encerrada por abuso", mas ainda não trava o envio, e o envio seguinte recebe o `409` com "Erro:". O mesmo vale para o `403` do IP bloqueado: a interface o mostra como erro até a F05, e a página ainda não mostra o bloqueio ao carregar (F06).
- **Duas mensagens ruins simultâneas podem passar do limite sem encerrar.** A decisão de encerrar usa a sequência lida no início do turno. Com a sequência em 1 e duas mensagens ruins chegando ao mesmo tempo, as duas vão ao agente e a sequência chega a 3 sem encerrar; a próxima mensagem ruim encerra. Nenhuma mensagem ruim se perde, porque o incremento é atômico, que é o que o PRD exige (`docs/F02-sequencia-de-mensagens-ruins-e-encerramento-por-abuso/spec.md §Assumptions`).
- **Dois turnos simultâneos podem deixar o contador de turnos sem avanço no limite sem encerrar.** A decisão de encerrar usa o contador lido no início do turno. Com o contador no limite menos 2 e dois turnos sem avanço ao mesmo tempo, os dois vão ao agente e o contador chega ao limite sem encerrar; o próximo turno sem avanço encerra. Nenhum turno se perde, porque o incremento é atômico (`docs/F07-encerramento-por-turnos-sem-avanco/spec.md §Technical Decisions`, D-14).
- **Reenviar depois de uma falha do provedor conta como repetição.** A mensagem do lead é gravada antes de o agente rodar. Se o turno falha (`429` ou `503` do provedor, ou `500`), a sequência não muda, mas o reenvio do mesmo texto conta como repetição da mensagem que falhou. Um reenvio sozinho não encerra a conversa.
- **O bloqueio por IP pega quem divide o IP.** Rede compartilhada (empresa, CGNAT) bloqueada por engano só sai com o desbloqueio manual descrito em "Proteção contra abuso", que o dono faz a pedido do email de contato. Não há bloqueio por faixa de IP nem proteção contra abuso distribuído entre IPs, e o bloqueio supõe que a sessão do banco use UTC (como na Neon e na CI).
- **Os limites de uso são aproximados e não há autenticação.** Os limites só valem com `DEMO_MODE=1`. O global conta mensagens, não chamadas ao provedor (cada mensagem faz duas chamadas de chat e, quando chega o motivo, uma de embeddings). O dia é contado em UTC, enquanto a cota do Gemini zera à meia-noite do Pacífico.

## Documentação

- [CHANGELOG.md](CHANGELOG.md): histórico de versões
- [frontend/README.md](frontend/README.md): uso da interface de teste

## Autor

**Renato Saldanha** · [GitHub](https://github.com/renato-saldanha) · [renatosaldanha.com.br](https://www.renatosaldanha.com.br)

## Licença

MIT
