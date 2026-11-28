# API WhatsApp com LangGraph e RAG

API NestJS que processa mensagens WhatsApp usando LangGraph, extrai variáveis do funil de qualificação, qualifica leads via RAG (Pinecone) e gerencia expiração de sessão.

[![CI](https://github.com/renato-saldanha/talk-to-api/actions/workflows/ci.yml/badge.svg)](https://github.com/renato-saldanha/talk-to-api/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-20-5FA04E?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-10-E0234E?logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-1C3C3C?logo=langgraph&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker%20Compose-2496ED?logo=docker&logoColor=white)

## Sobre o projeto

Projeto de portfólio que simula o atendimento automatizado de uma correspondente de financiamento imobiliário via WhatsApp. Um agente conversacional conduz o lead por um funil de qualificação (nome → idade → motivo para comprar o imóvel) e decide, com base em busca semântica, se o lead está qualificado para uma simulação gratuita com um especialista.

O projeto demonstra:

- Orquestração de agentes com **LangGraph** (grafo de estados com nós especializados)
- **RAG** com Pinecone e embeddings da OpenAI para classificação por similaridade semântica
- API REST em **NestJS** com Prisma/PostgreSQL e gerenciamento de sessão com expiração
- Ambiente 100% containerizado (**Docker Compose**) com setup automático
- Testes unitários, de integração e e2e com cobertura mínima de 85% e pipeline de **CI/CD** no GitHub Actions

## Início rápido

1. Clone o repositório
2. Copie `.env.example` para `.env` e preencha as variáveis
3. Execute: `docker-compose up` (ou `docker-compose up --build` na primeira vez)

Pronto! A API estará disponível em `http://localhost:8000` e o frontend em `http://localhost:3000`. Nenhuma configuração manual é necessária após preencher o `.env`.

Tudo é executado automaticamente:

- PostgreSQL é iniciado
- Migrations são aplicadas
- Pinecone é populado com motivos fortes
- API inicia e fica pronta para uso
- Frontend é servido via nginx

## Stack

- **NestJS** – Framework Node.js
- **TypeScript** – Linguagem
- **PostgreSQL** – Banco de dados (Docker Compose)
- **Prisma** – ORM
- **LangGraph** – Agente de conversação
- **OpenAI** – LLM (gpt-4o-mini) e embeddings; também funciona com o Gemini (plano gratuito) via API compatível
- **Pinecone** – Vector database para RAG

## Estrutura do projeto

```
src/
├── agents/              # Agente LangGraph, grafo e nós
│   ├── graph/           # Grafo do funil
│   │   ├── funnel-graph.ts
│   │   └── nodes/       # analyze-message, detect-step, validate-response, query-pinecone, generate-response
│   └── state/           # conversation-state
├── conversations/       # Controller, service e DTOs
├── core/                # Configuração, database (Prisma), env-validator
├── health/              # Health check
├── services/            # RAG, sessão, conversation, pinecone-seed
├── scripts/             # seed-pinecone (entrypoint do Docker ou `npm run seed:pinecone`)
└── main.ts
```

## Endpoints

### POST /conversations/:phoneNumber/messages

Processa uma mensagem do usuário e retorna a resposta do agente.

**Requisição:**

```json
{
  "content": "Olá, meu nome é Maria"
}
```

**Resposta:**

```json
{
  "type": "text",
  "content": "Prazer, Maria! Quantos anos você tem?",
  "conversation": {
    "phoneNumber": "5511999999999",
    "status": "active",
    "funnelStep": "collect_age",
    "variables": {
      "name": "Maria"
    }
  }
}
```

### GET /conversations/:phoneNumber/status

Retorna o status atual da conversa.

**Resposta:**

```json
{
  "phoneNumber": "5511999999999",
  "status": "active",
  "funnelStep": "collect_age",
  "variables": {
    "name": "Maria",
    "age": 35,
    "purchaseReason": "Quero sair do aluguel"
  }
}
```

### GET /health

Verifica a saúde da API e as conexões com dependências.

**Resposta (serviços conectados):**

```json
{
  "status": "ok",
  "database": "connected",
  "pinecone": "connected"
}
```

Se PostgreSQL ou Pinecone estiverem indisponíveis, `status` será `"error"` e os respectivos campos `"disconnected"`.

## Variáveis de ambiente

Copie `.env.example` para `.env` e configure:

- `PORT` – Porta da API (padrão: 8000; usado pelo Docker)
- `DATABASE_URL` – URL de conexão PostgreSQL
- `LLM_API_KEY` – Chave da API do modelo: OpenAI ou Gemini, veja abaixo (alias aceito: `OPENAI_API_KEY`)
- `OPENAI_BASE_URL` – URL base de uma API compatível com a OpenAI (opcional; alias `LLM_BASE_URL`; padrão: OpenAI)
- `OPENAI_MODEL` – Modelo de chat (padrão: gpt-4o-mini)
- `OPENAI_TEMPERATURE` – Temperature do chat para todos os nós (vazio: 0.7 na análise e 0.8 na resposta). Modelos de raciocínio, como `gpt-6-luna`, só aceitam `1`
- `OPENAI_EMBEDDING_MODEL` – Modelo de embeddings (padrão: text-embedding-3-small)
- `EMBEDDING_DIMENSIONS` – Dimensão dos embeddings e do índice Pinecone (padrão: 1536)
- `PINECONE_API_KEY` – Chave da API Pinecone
- `PINECONE_INDEX_NAME` – Nome do índice Pinecone
- `PINECONE_ENVIRONMENT` – Ambiente Pinecone
- `SESSION_EXPIRY_MINUTES` – Minutos para expiração de sessão (padrão: 15)
- `RAG_QUALIFIED_SCORE_THRESHOLD` – Threshold para qualificação (padrão: 0.6)
- `SKIP_PINECONE_SEED` – Pular seed do Pinecone (0 ou 1, padrão: 0)
- `FRONTEND_URL` – URL do frontend para CORS (opcional; padrão: `http://localhost:3000`)
- `DEMO_MODE` – `1` ativa os limites de uso da demonstração pública (padrão: 0)
- `RATE_LIMIT_IP_PER_MINUTE`, `RATE_LIMIT_IP_PER_DAY`, `RATE_LIMIT_DAILY_TOTAL` – limites do modo demonstração (padrões: 6, 60 e 300)

## Usar Gemini (plano gratuito)

A API compatível com a OpenAI do Gemini aceita chat completions e embeddings, então basta configurar o `.env` (ou as variáveis do ambiente); o código não muda. Os padrões continuam sendo OpenAI.

```env
LLM_API_KEY=<chave do Google AI Studio>
OPENAI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
OPENAI_MODEL=gemini-3.5-flash-lite
OPENAI_EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768
```

- Crie a chave em https://aistudio.google.com/apikey (não exige cartão). Os modelos acima têm camada gratuita; os limites por minuto e por dia aparecem no AI Studio e são aplicados por projeto. Se a cota estourar, a API responde `429` com mensagem em português.
- Alternativas gratuitas de chat: `gemini-3.1-flash-lite` e `gemini-3.8-flash`. Para embeddings também existe `gemini-embedding-2`.
- `gemini-embedding-001` gera 3072 dimensões por padrão e aceita de 128 a 3072 (recomendados: 768, 1536 e 3072). `EMBEDDING_DIMENSIONS` é enviado como `dimensions` nas chamadas de embeddings e define a dimensão do índice Pinecone criado pelo seed.
- Embeddings de modelos diferentes não são comparáveis: ao trocar de provedor ou de dimensão, use outro `PINECONE_INDEX_NAME` (ou apague o índice) e rode o seed novamente. O seed falha com mensagem clara se o índice existente tiver outra dimensão.
- A escala das similaridades muda entre modelos. Se o resultado da qualificação não fizer sentido, ajuste `RAG_QUALIFIED_SCORE_THRESHOLD`.
- No Docker, `OPENAI_BASE_URL` e `EMBEDDING_DIMENSIONS` são repassados pelo `docker-compose.yml`.

## Deploy na Vercel (demonstração pública)

O projeto roda na Vercel (plano gratuito) como uma Vercel Function NestJS, com PostgreSQL da Neon e o frontend estático (`frontend/`) servido pela própria aplicação na mesma origem.

1. `vercel link` e `vercel integration add neon --billing-plan free_v3` (provisiona `DATABASE_URL` e `DATABASE_URL_UNPOOLED`).
2. Aplique as migrations a partir da sua máquina, usando a conexão direta:
   ```bash
   vercel env pull .env.production.local --environment=production
   DATABASE_URL="<valor de DATABASE_URL_UNPOOLED>" npx prisma migrate deploy
   ```
3. Cadastre as variáveis (`vercel env add NOME production`): `LLM_API_KEY`, `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_ENVIRONMENT` (use `aws-us-east-1`: o plano Starter do Pinecone só cria índices serverless na AWS us-east-1), `DEMO_MODE=1` e, para o Gemini, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `OPENAI_EMBEDDING_MODEL` e `EMBEDDING_DIMENSIONS`.
4. Popule o Pinecone (não há entrypoint na Vercel). Com as variáveis em um `.env` local (ignorado pelo git, por exemplo via `vercel env pull .env --environment=production`):
   ```bash
   npm run seed:pinecone
   ```
5. `vercel deploy --prod`.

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

Para ver o caminho `rejected`, use outro número e o motivo "Só estou pesquisando preços".

Sem as chaves, a aplicação sobe, `GET /health` responde `200` e `POST /conversations/:phone/messages` responde `503` com mensagem clara.

**Proteções da rota pública** (`POST /conversations/:phoneNumber/messages`):

- Mensagem com no máximo 500 caracteres (`400` acima disso).
- Com `DEMO_MODE=1`: limite por IP por minuto e por dia (`429`) e limite diário global (`503`). Os contadores ficam na tabela `usage_counters` do PostgreSQL, atualizados de forma atômica. O limite global é aproximado: o dia é UTC (a cota do Gemini zera à meia-noite do Pacífico), cada mensagem usa 2 chamadas de chat e 1 de embeddings, e o IP vem dos cabeçalhos da Vercel.
- Cota do provedor excedida: `429`; chave ausente ou inválida: `503`. Em ambos os casos a mensagem não é salva como rejeição do lead.
- O frontend exibe a faixa "Modo demonstração" quando não está em `localhost`. Em qualquer ambiente, ele gera um número de telefone fictício novo a cada carregamento da página.

O NestJS serve `frontend/` (quando a pasta existe) com `useStaticAssets`; no `docker-compose` o frontend continua sendo servido pelo nginx.

## Desenvolvimento

### Setup local

```bash
npm install
npx prisma generate
npx prisma migrate dev
npm run start:dev
```

### Testes

```bash
# Testes unitários + integração (entrypoint, etc.)
npm test

# Com cobertura (mínimo 85%)
npm run test:cov

# Testes e2e (API com mocks; requer build)
npm run test:e2e

# Modo watch
npm run test:watch
```

- `npm test` executa testes em `**/*.spec.ts` e `**/*.integration.spec.ts`.
- `npm run test:e2e` executa `test/**/*.e2e-spec.ts` (config em `test/jest-e2e.json`).

### Migrations

```bash
# Criar nova migration
npx prisma migrate dev

# Aplicar migrations (produção)
npx prisma migrate deploy
```

## Fluxo do funil

A conversa segue em português:

1. **collect_name** – Coleta o nome do usuário  
   - Ex.: Cliente: "Oi" → IA: "Olá! Sou a assistente de financiamento imobiliário. Como você se chama?"  
   - Cliente: "Maria" → IA: "Prazer, Maria! Quantos anos você tem?"
2. **collect_age** – Coleta a idade, que define o prazo máximo do financiamento (se o lead responder com a data de nascimento, a idade é calculada)  
   - Ex.: Cliente: "Tenho 35 anos" → IA: "Obrigada! Qual o principal motivo para comprar um imóvel agora?"
3. **collect_purchase_reason** – Coleta o motivo para comprar o imóvel  
   - Motivo forte (alta similaridade no RAG) → **qualified**  
   - Motivo fraco (baixa similaridade) → **rejected**
4. **qualified** – Lead qualificado (motivo forte encontrado via RAG)  
   - Ex.: "Sair do aluguel é um ótimo objetivo, Maria! Vamos agendar uma simulação gratuita com um especialista?"
5. **rejected** – Lead não qualificado (motivo fraco)  
   - Ex.: "Obrigada pelo contato, Maria! Por enquanto não vamos agendar a simulação, mas posso te enviar conteúdos sobre financiamento."

## Gerenciamento de sessão

- Sessões expiram após 15 minutos sem atividade
- Status pode transicionar: `active` → `expired` | `qualified` | `rejected`
- `lastActivity` é atualizado automaticamente a cada mensagem

## RAG e qualificação

O sistema usa RAG (Retrieval Augmented Generation) com Pinecone para qualificar leads:

- Motivos fortes são armazenados no Pinecone
- Quando o usuário fornece um motivo, o sistema busca motivos similares
- Se a similaridade for ≥ 0,6, o lead é qualificado (com `text-embedding-3-small`, motivos fortes escritos de outro jeito ficam entre 0,67 e 0,89; motivos fracos, entre 0,32 e 0,41)
- Caso contrário, o lead é rejeitado

**Motivos fortes pré-cadastrados:**

- "Quero sair do aluguel e ter minha casa própria"
- "Vou me casar e precisamos de um lugar para morar"
- "Minha família está crescendo e o apartamento ficou pequeno"
- "O proprietário pediu o imóvel e preciso me mudar em poucos meses"
- "Fui transferido a trabalho e vou me mudar de cidade"

Ao mudar essa lista em `pinecone-seed.service.ts`, o próximo seed regrava o índice automaticamente.

## Docker

### Build

```bash
docker-compose build
```

### Executar

```bash
docker-compose up
# ou, na primeira vez: docker-compose up --build
```

### Logs

```bash
docker-compose logs -f api
```

### Parar

```bash
docker-compose down
```

### Limpar volumes

```bash
docker-compose down -v
```

## Frontend

Uma interface web simples está disponível para testar a API:

- **URL**: `http://localhost:3000`
- **Funcionalidades**:
  - Campo para configurar número de telefone
  - Área de chat que simula conversas WhatsApp
  - Exibição do status da conversa e informações coletadas
  - Indicadores visuais para diferentes status (active, qualified, rejected, expired)

### Testar pelo frontend

1. Com o projeto rodando (`docker-compose up`), abra `http://localhost:3000` no navegador.
2. O número de telefone é gerado a cada carregamento da página (número fictício novo, para não cair numa conversa já encerrada). Ajuste a URL da API se precisar (padrão: http://localhost:8000).
3. Clique em **Verificar Status** para ver o status atual da conversa (ou "-" se ainda não houver conversa).
4. Digite uma mensagem no campo de texto e clique em **Enviar** (ou pressione Enter).
5. Siga o fluxo do funil: a IA pede nome → idade → motivo para comprar o imóvel. Motivos fortes (ex.: "Quero sair do aluguel e ter minha casa própria") levam a **qualified**; motivos fracos (ex.: "Só estou pesquisando preços") levam a **rejected**.

Para mais detalhes e opções de servidor local, consulte [frontend/README.md](frontend/README.md).

## Automação

O sistema é totalmente automatizado:

1. **Entrypoint** (`entrypoint.sh`) executa:
   - Aguarda PostgreSQL estar pronto
   - Valida variáveis de ambiente
   - Gera Prisma Client
   - Aplica migrations
   - Popula Pinecone (se necessário)
   - Inicia servidor NestJS

2. **Docker Compose** garante:
   - PostgreSQL inicia primeiro com health check
   - API aguarda PostgreSQL estar saudável
   - Frontend é servido via nginx
   - Dependências são resolvidas automaticamente

## Licença

MIT
