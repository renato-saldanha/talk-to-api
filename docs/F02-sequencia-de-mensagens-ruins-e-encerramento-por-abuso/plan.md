# Implementation Plan: Sequência de mensagens ruins e encerramento por abuso

**Prerequisites:**
- Node.js com as dependências do projeto instaladas (`npm ci`) e o Prisma Client gerado de novo (`npx prisma generate`) depois da mudança no schema, como no CI.
- F01 integrada em `main`: `src/conversations/message-classifier.ts` com `classifyMessage`.
- Nenhuma dependência nova.
- Variável de ambiente nova e opcional: `ABUSE_BAD_STREAK` (padrão 3).
- A migration nova precisa ser aplicada na Neon antes do merge, como manda o passo 2 do deploy no README, porque o merge publica em produção.

### Stage 1: Dados e regras do encerramento

**1. Migration e schema** - Acrescentar o status de encerramento por abuso e o contador da sequência de mensagens ruins ao schema do Prisma, com uma migration aditiva que deixa as conversas existentes com sequência zero. Os nomes, os tipos e o SQL estão nas Sections 4 e 6 da spec.

**2. Módulo das regras do encerramento** - Criar o módulo puro com o limite configurável, a despedida fixa, a escolha da mensagem anterior de referência que pula mensagens sem texto, a linha de log e os tipos da regra e do evento de encerramento. As assinaturas estão na Section 5 da spec.

**3. Gravação do encerramento e da sequência** - Acrescentar ao serviço de persistência das conversas a gravação do encerramento numa transação que só age sobre conversa ativa, e permitir que a atualização do turno grave a sequência como incremento atômico ou como zero. O comportamento está nas Sections 3 e 6 da spec.

### Stage 2: Fluxo da mensagem

**4. Sequência e encerramento no turno** - No serviço de conversas, classificar cada mensagem do lead com o classificador da F01, encerrar antes do agente quando uma mensagem ruim faz a sequência alcançar o limite e, nos demais turnos, gravar a sequência no fim do turno conforme a mensagem e a etapa. O encerramento registra o log, avisa o ouvinte opcional do evento e devolve a despedida no formato atual. O fluxo está na Section 4 da spec.

**5. Conversa encerrada por abuso** - Tratar o novo status como conversa encerrada, com a mesma recusa que as conversas qualificadas e rejeitadas já recebem. A expiração por inatividade e a consulta de status já se comportam como o PRD pede e não mudam.

**6. Código de resposta da rota** - Fazer a rota de mensagens responder 200 em todo turno processado, como o PRD pede para o encerramento. A decisão está na Section 3 da spec.

### Stage 3: Documentação

**7. README** - Documentar a regra numa subseção de proteção contra abuso e atualizar as funcionalidades, a tabela de variáveis, o caminho da requisição, a tabela de códigos, o status do funil e as limitações. O conteúdo de cada trecho está na Section 4 da spec.

**8. CHANGELOG e exemplo de ambiente** - Abrir a seção de mudanças ainda não lançadas no CHANGELOG com o encerramento por abuso e a mudança do código de resposta, e acrescentar a variável nova ao exemplo de ambiente.
