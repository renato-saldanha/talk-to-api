# Implementation Plan: Encerramento por turnos sem avanço

**Prerequisites:**
- Node.js com as dependências do projeto instaladas (`npm ci`) e o Prisma Client gerado de novo (`npx prisma generate`) depois da mudança no schema, como na CI.
- F02 integrada em `main`: `src/conversations/abuse-closure.ts`, o encerramento por abuso em `ConversationsService` e `ConversationService.closeForAbuse`.
- Nenhuma dependência nova.
- Variável de ambiente nova e opcional: `ABUSE_NO_PROGRESS_TURNS` (padrão 6).
- Mudança em zona vermelha (encerramento por abuso, chamadas ao LLM, migrations): a entrega é marcada assim e passa por revisão humana.

### Stage 1: Dados e regras do encerramento

**1. Migration e schema** - Acrescentar o contador de turnos seguidos sem avanço ao schema do Prisma, com uma migration aditiva que deixa as conversas existentes com zero. O nome, o tipo e o SQL estão nas Sections 4 e 6 da spec.

**2. Limite, regra, evento e log** - No módulo puro do encerramento, acrescentar o limite configurável com a mesma leitura do limite da sequência, a regra de turnos sem avanço, o número de turnos no evento e a linha de log própria dessa regra. As decisões estão em D-04, D-11 e D-12 da spec.

**3. Gravação do encerramento e do contador** - Permitir que o serviço de persistência grave o contador na transação do encerramento, só quando informado, e que a atualização do turno grave o contador como zero ou como incremento atômico. O comportamento está em D-09 e D-10 da spec.

### Stage 2: Grafo do funil

**4. Estado do grafo e sinal de falha do Pinecone** - Acrescentar ao estado e aos canais do grafo a etapa do início do turno, o contador, o limite, a decisão de encerrar e o sinal de falha do Pinecone, e fazer o nó do Pinecone marcar a falha técnica. Os campos estão nas Sections 4 e 5 da spec.

**5. Ponto de encerramento** - Criar o nó de encerramento e o roteamento depois da validação, que vai ao Pinecone primeiro, encerra quando a etapa não mudou e o contador alcança o limite e gera a resposta nos demais casos. A regra está em D-06 da spec.

**6. Entrada e saída do agente** - Fazer o serviço do agente receber o contador e o limite, montar o estado inicial com a etapa do início do turno e devolver a decisão de encerrar e o sinal de falha do Pinecone. O contrato está em D-13 e na Section 5 da spec.

### Stage 3: Turno e documentação

**7. Contador e encerramento no turno** - No serviço de conversas, passar o contador e o limite ao agente, encerrar pelo encerramento da F02 com a regra de turnos sem avanço quando o grafo decide, com o contador no limite, a sequência do turno e sem os dados extraídos, e gravar o contador no fim dos demais turnos. O fluxo está na Section 2 e em D-07 a D-10 da spec.

**8. README** - Documentar a regra na subseção de proteção contra abuso e atualizar as funcionalidades, a tabela de variáveis, o diagrama do grafo, o caminho da requisição e a limitação conhecida que a regra nova torna falsa. Os trechos estão em D-20 da spec.

**9. CHANGELOG e exemplo de ambiente** - Acrescentar à seção de mudanças ainda não lançadas o encerramento por turnos sem avanço, a variável e a migration, e incluir a variável no exemplo de ambiente.

### Stage 4: Migration na Neon (owner)

**10. Aplicar a migration na Neon** - Antes do merge, com a URL de produção que só o dono tem, aplicar a migration desta funcionalidade na Neon pelo comando de migrations do projeto, como manda o passo de deploy do README, e conferir que a coluna nova existe com as conversas preservadas.
