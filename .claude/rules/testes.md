---
name: testes
description: Como escrever testes — estilo, dublês, TDD, dados sintéticos e o que nunca se edita para passar.
paths:
  - "src/**/*.spec.ts"
  - "test/**"
---

## Testes

- **Comando:** `npm test`. Os testes espelham a estrutura do código; um assert por conceito; o nome do teste diz o comportamento em pt-BR.
- **TDD** (Regra 20): o teste vermelho vem antes e falha pelo motivo certo. O teste que reproduz o bug vem antes da correção.
- **Dublê só na fronteira** (cliente externo, relógio, arquivo, rede), nunca no módulo sob teste. Prefira dublê escrito à mão a mock; mock só para registrar chamada que é o comportamento.
- **Modelo de IA:** para provar o que **chega** ao modelo, use um dublê que registra a requisição, não um mock do ponto de chamada. Caminho que **não** deve chamar o modelo usa dublê que falha se for invocado. Medição de comportamento do modelo segue a Regra 25.
- **Oráculo independente:** o resultado esperado é calculado sem o código sob teste, a partir do dado bruto. Nunca derive o esperado do que está sendo testado.
- **Determinismo:** teste não depende de tempo real, ordem de execução nem estado global (variável de ambiente, nível de log ou de aviso, configuração de módulo): prazos e relógio entram por parâmetro, sem `sleep`, e o que altera estado global restaura no fim. Todo teste novo passa sozinho, em processo próprio (`npm test` só com ele), e na suíte inteira.
- **Guarda que falha aberto** (`except Erro: log; continua`) testada só com mock pode estar quebrada e invisível. Exija prova de que o caminho feliz roda contra o serviço real ou um duplo fiel.
- **Snapshots, arquivos de referência e gabaritos não se editam para passar.**
- **Teste de integração** com git, arquivos ou rede usa diretório temporário e nunca toca o repositório real. Rede real só em teste marcado e fora da verificação padrão.
- **Teste que depende de ferramenta ausente** se adapta ou pula **com motivo explícito**; nunca falha por acidente nem passa em silêncio.
- Dado de teste é sintético (Regra 28).
- **LLM mockado e chamadas contadas:** os testes do serviço de conversas rodam com o LLM mockado e contam as chamadas aos mocks: 0 no encerramento decidido pelo código, no máximo 1 (a análise) quando a decisão vem do texto sem sentido ou do turno sem avanço, 0 em requisição de IP bloqueado. (fonte: PRD §4)
- **Guard com contador mockado:** requisição de IP bloqueado faz 0 incrementos nos contadores por minuto, por dia e global. (fonte: PRD §4)
- **Classificação sem dublê:** os testes da função de classificação de mensagens rodam sem mock de banco nem de LLM. (fonte: PRD §9)
- **Visitante legítimo:** os 4 cenários do README (motivo forte, motivo vago, data de nascimento no lugar da idade, uma pergunta sobre a idade) nunca terminam em `abuse`, nem conversas com até 5 turnos seguidos sem avanço de etapa. (fonte: PRD §9)
- **Interface conferida à mão:** encerramento e bloqueio na interface são verificados manualmente, rodando local com `DEMO_MODE=1`, antes do merge. (fonte: PRD §4)
