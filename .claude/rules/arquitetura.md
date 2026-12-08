---
name: arquitetura
description: Camadas, direção das dependências e papel de cada módulo do projeto.
paths:
  - "src/**/*.ts"
---

## Camadas e dependências

| Camada | O que contém | Não pode |
|---|---|---|
| `src/conversations/` | HTTP: controller, DTO, guard e orquestração do turno | acessar o Prisma direto; a persistência passa por `src/services/` |
| `src/agents/` | grafo do funil, nós e estado | acessar o banco ou depender de `src/conversations/` |
| `src/services/` | persistência, sessão, limites de uso e RAG | depender de `src/conversations/` ou de `src/agents/` |
| `src/core/` | Prisma, configuração e tradução de erros | depender de qualquer outra camada |

Direção permitida: `conversations` → `agents`, `services`, `core`; `agents` → `services` (RAG); `services` → `core`. (fonte: README, seção "Arquitetura", e imports atuais de `src/`)

## Regras de construção

- Dependências sempre apontam num único sentido; import circular é erro.
- Colaboradores chegam por construtor ou parâmetro; proibido instanciar dependência concreta dentro de regra de negócio.
- Configuração vem de um único ponto; variável nova entra no mesmo lugar em que as outras são documentadas.
- A classificação de mensagens ruins roda antes de qualquer chamada ao LLM, para toda mensagem de uma conversa ativa. (fonte: PRD §6 F01)
- A detecção de texto sem sentido reaproveita a chamada de análise que já existe: nenhuma chamada nova ao LLM. (fonte: PRD §6 F03)
- O grafo recebe do serviço a etapa do início do turno, o contador de turnos sem avanço e o limite, e só devolve a decisão de encerrar; quem grava é o serviço. (fonte: PRD §6 F07)
