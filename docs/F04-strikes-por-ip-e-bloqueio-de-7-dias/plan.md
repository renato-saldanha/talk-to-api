# Implementation Plan: Strikes por IP e bloqueio de 7 dias

**Prerequisites:**
- Node.js com as dependências do projeto instaladas (`npm ci`) e o Prisma Client gerado (`npx prisma generate`), como na CI.
- F02 integrada em `main`: `ProcessMessageOptions.onAbuseClosed` e `AbuseClosedEvent` em `src/conversations/abuse-closure.ts` e `src/conversations/conversations.service.ts`.
- Nenhuma dependência nova e nenhuma migration.
- Variáveis de ambiente novas e opcionais: `ABUSE_STRIKES_TO_BLOCK` (padrão 3), `ABUSE_BLOCK_DAYS` (padrão 7) e `CONTACT_EMAIL` (sem padrão; nunca no repositório).
- Para os testes de integração, um PostgreSQL local apontado por `TEST_DATABASE_URL` (README §Testes).
- A entrega toca zonas vermelhas (guard, hash do IP, encerramento por abuso e email de contato): a PR é marcada "zona vermelha", com a prova pedida em `.claude/rules/zonas-vermelhas.md`.

### Stage 1: Regras e armazenamento do bloqueio

**1. Módulo das regras do bloqueio** - Criar o módulo puro com os limites padrão, a leitura das três variáveis, a mensagem de bloqueio, as chaves de strike e de bloqueio e as linhas de log. Os nomes e as regras de leitura estão nas Sections 3, 4 e 5 da spec.

**2. Strikes, bloqueio e limpeza nos contadores** - Acrescentar ao serviço de limites de uso o registro do strike com a contagem da janela e a gravação do bloqueio, a consulta da situação de bloqueio e a preservação de strikes e bloqueios recentes na limpeza diária. As chaves e as consultas estão na Section 6 da spec.

### Stage 2: Guard e registro do strike

**3. Bloqueio no guard** - Expor o hash do IP como função única e checar o bloqueio logo depois do modo demonstração, respondendo com a mensagem de bloqueio antes de qualquer contador. A ordem e o código de resposta estão nas Sections 3 e 5 da spec.

**4. Ouvinte do encerramento por abuso** - Criar o serviço que, por requisição, monta o ouvinte do encerramento só no modo demonstração e com IP conhecido, registra o strike, escreve os logs e trata a falha da gravação sem afetar o encerramento. O comportamento está na Section 3 da spec.

**5. Resposta do encerramento que bloqueia** - Fazer o controller passar o ouvinte ao serviço de conversas e acrescentar os campos do bloqueio à resposta quando o encerramento bloqueou o IP, registrando o serviço novo no módulo. A forma da resposta está na Section 5 da spec.

### Stage 3: Documentação

**6. README** - Documentar os strikes e o bloqueio na seção de proteção contra abuso, o 403 na tabela de códigos, as três variáveis na tabela de variáveis e o desbloqueio manual, ajustando os destaques técnicos e as limitações. O conteúdo está na Section 4 da spec.

**7. CHANGELOG e exemplo de ambiente** - Acrescentar a entrada da funcionalidade na seção de mudanças não lançadas e as variáveis novas ao exemplo de ambiente, com o email de contato vazio.

### Stage 4: Configuração da demonstração publicada (owner)

**8. Variáveis na Vercel** - O dono cadastra `CONTACT_EMAIL` nas variáveis de produção da Vercel (e, se quiser valores diferentes dos padrões, `ABUSE_STRIKES_TO_BLOCK` e `ABUSE_BLOCK_DAYS`) antes do merge, porque o merge publica a demo; sem a variável, a mensagem de bloqueio sai sem a linha de contato.
