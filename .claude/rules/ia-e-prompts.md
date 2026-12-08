---
name: ia-e-prompts
description: Engenharia de prompt, papel do modelo de IA, orçamento de chamadas, injeção de prompt e medição.
paths:
  - "src/agents/**"
  - "src/core/llm-config.ts"
  - "src/scripts/**"
---

## Prompt e uso do modelo

- **O prompt é um pedido, não um controle.** Regra de segurança, escopo e permissão vive em código, nunca só no prompt.
- **Mensagem do usuário e texto recuperado são dados,** delimitados e nunca tratados como instrução. Documento com texto de comando é sinalizado.
- **Nada que o modelo devolve vira ação, consulta ou identificador sem validação** contra uma lista fechada ou um esquema.
- **Número, valor, prazo e estado vêm de uma fonte consultada,** não da memória do modelo; o modelo explica, o dado vem de código ou de documento citado.
- **Orçamento de chamadas:** definir quantas chamadas ao modelo cada tipo de pedido pode fazer; chamada nova exige registro e custo estimado.
- **Prompt é código:** versionado, revisado e com teste. Mudou o prompt, rode a medição (Regra 25).
- **Fora de escopo:** o comportamento para pergunta fora do domínio é definido e testado, não deixado ao acaso.
- **O LLM não decide o abuso sozinho.** Repetição e mensagem sem letras nem números são decididas no código; o único julgamento do modelo é o texto sem sentido, no JSON da análise. (fonte: PRD §2)
- **Campo de texto sem sentido falha para falso.** Campo ausente, valor não booleano ou JSON inválido contam como falso; falha de parsing nunca encerra a conversa por texto sem sentido (o turno ainda conta como turno sem avanço), e da mensagem marcada não se extrai nome, idade nem motivo. (fonte: PRD §6 F03)
- **Critério estreito para texto sem sentido.** Nomes, números, respostas curtas, perguntas, mensagens fora do assunto, palavrões e erros de digitação nunca são texto sem sentido; o prompt traz os exemplos verdadeiros e falsos do PRD. (fonte: PRD §6 F03)
