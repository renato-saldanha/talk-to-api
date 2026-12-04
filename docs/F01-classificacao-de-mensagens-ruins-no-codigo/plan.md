# Implementation Plan: Classificação de mensagens ruins no código

**Prerequisites:**
- Node.js com as dependências do projeto instaladas (`npm ci`) e o Prisma Client gerado (`npx prisma generate`), como no CI. O build depende dele.
- Nenhuma variável de ambiente nova. Banco, chave do LLM e Pinecone não são necessários.
- Nenhum arquivo de configuração novo.

### Stage 1: Classificador de mensagens

**1. Módulo do classificador e normalização** - Criar o módulo puro do classificador ao lado do serviço de conversas, com o tipo da classificação e a normalização das mensagens na ordem que o PRD define. As regras de pontuação, espaços e minúsculas estão nas Sections 3, 4 e 5 da spec.

**2. Regras de classificação** - Implementar a classificação que aplica primeiro a regra da mensagem sem letras nem números, depois a da repetição em relação à mensagem anterior do lead, e trata os demais casos como válidos. A função não guarda estado entre chamadas e não importa nada de banco nem de LLM. A interface e os exemplos estão na Section 5 da spec.
