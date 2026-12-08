# Proteção contra abuso na demonstração do talk-to-api

## 1. Executive Summary

A demonstração pública do talk-to-api (https://talk-to-api-pi.vercel.app) é um agente de pré-triagem de financiamento imobiliário: conversa com o lead, coleta nome, idade e motivo da compra e decide se o lead é qualificado. Cada mensagem processada faz duas chamadas de chat à OpenAI, pagas com crédito do dono da demonstração, e as duas enviam o histórico inteiro da conversa. Hoje a demo só limita mensagens por IP (6 por minuto, 60 por dia) e no total (300 por dia). Nada olha o conteúdo das mensagens nem a conversa.

Esta versão acrescenta uma proteção contra abuso em duas camadas. Na primeira, dentro de uma conversa, duas regras encerram a conversa com uma despedida amigável e fixa. Três mensagens ruins seguidas na mesma etapa do funil encerram sem chamar o LLM; conta como ruim a mensagem que repete a anterior, a que só tem emoji ou símbolos e o texto sem sentido. Seis turnos seguidos sem avanço de etapa também encerram, seja qual for o conteúdo das mensagens, para que intercalar mensagens válidas ou conversar fora do assunto não escape da regra. Na segunda camada, que vale no modo demonstração, cada conversa encerrada por abuso conta um strike para o IP do visitante. No terceiro strike em 7 dias, o IP fica bloqueado por 7 dias, com uma mensagem amigável e um contato para quem foi bloqueado por engano.

O valor é proteger o crédito da OpenAI e a cota diária compartilhada da demo sem prejudicar quem testa de verdade. Um ou dois desvios seguidos, como uma pergunta ou um erro de digitação, continuam tolerados, e até cinco turnos seguidos sem avanço de etapa também. O encerramento é decidido por regras testáveis, e o visitante sempre vê uma mensagem em português, que fica na tela e não leva o prefixo "Erro:".

## 2. Problem and Opportunity

### The Problem

**O abuso lento passa pelo limite por minuto**
- O limite por IP é de 6 mensagens por minuto de relógio UTC. No caso registrado em 04/12/2026, o visitante mandou "35" 10 vezes (uma como idade e nove como repetição), com intervalos de 4 a 27 segundos. O limite disparou uma única vez, e 8 repetições foram processadas.
- Cada repetição processada fez 2 chamadas de chat: foram 16 chamadas na fase de abuso de uma única conversa.
- O limite diário por IP, de 60 mensagens, deixa um único visitante gastar até 120 chamadas de chat por dia.

**O custo de cada turno cresce com a conversa**
- As duas chamadas de chat de cada turno (análise e resposta) enviam o histórico inteiro. Quanto mais o abuso dura, mais caro fica cada turno.
- O crédito é pré-pago. Em 04/12/2026 ele acabou, e toda mensagem, já a partir do "Oi", recebeu 429 até o dono adicionar US$ 5.
- Pelo painel da OpenAI, entre 27/11 e 04/12 a média foi de cerca de 294 tokens de entrada e 76 de saída por chamada, perto de US$ 0,00007 por chamada com o `gpt-6-luna`.

**Um abusador consome a cota de todos**
- O limite global é de 300 mensagens por dia, somando todos os visitantes. Um IP abusivo pode usar 60 delas (20% do total) e deixar os visitantes legítimos com 503 ("limite diário atingido") no fim do dia.

**Mensagens válidas escapam da sequência de mensagens ruins**
- A sequência de mensagens ruins zera a cada mensagem válida, e mensagem fora do assunto, cumprimento ou pergunta são válidas. Na sequência "oi", "1oy2io15", "oi", "1o2i6u1", "1o5uio1u", mesmo com o texto sem sentido detectado, a conta fica 1, zera, 1, 2, e a conversa não encerra.
- Quem quer gastar a cota de propósito se adapta: intercala um "oi" a cada duas mensagens ruins ou manda só mensagens fora do assunto ("tudo bem?", "me conta uma piada"). A conversa nunca encerra, nenhum strike é registrado e o IP gasta 60 mensagens (120 chamadas de chat) por dia, todo dia.

**Recarregar a página zera qualquer controle por conversa**
- A interface gera um telefone fictício novo a cada carregamento e a cada clique em "Nova conversa". Cada telefone é uma conversa nova, então um limite só por conversa é contornado com F5.

**O funil fica preso e não tem saída amigável**
- No caso registrado, o agente passou 8 turnos em "Coletando motivo", reformulando a mesma pergunta.
- Hoje a conversa só acaba quando o lead é qualificado ou rejeitado. Não há como encerrar uma conversa improdutiva.
- Os avisos de limite aparecem no chat como "Erro: Muitas mensagens em pouco tempo...", com cara de falha técnica.

### The Opportunity

- **Abuso lento** → contar mensagens ruins seguidas por etapa, e não por minuto, para que o ritmo deixe de importar (F01, F02, F03). No caso registrado, a conversa seria encerrada na 3ª repetição processada, com 4 chamadas de chat na fase de abuso em vez de 16.
- **Mensagens válidas escapam** → contar, à parte, os turnos seguidos sem avanço de etapa, sem olhar o conteúdo. No 6º turno seguido sem avanço a conversa encerra e gera strike. Um IP que intercala mensagens válidas ou só fala fora do assunto processa cerca de 18 mensagens (3 conversas de 6) antes do bloqueio de 7 dias, em vez de 60 por dia sem fim (F07). Quem responde o que o agente pede para avançar a etapa continua limitado só pelas 60 mensagens por dia (ver Out of Scope).
- **Custo crescente** → o turno que encerra não chama o LLM quando a regra é decidida no código (repetição, só emoji ou símbolos). Quando a decisão depende da análise (texto sem sentido ou turno sem avanço), chama só a análise (F02, F03, F07).
- **Cota de todos** → o bloqueio do IP é checado antes de todos os contadores, então tentativas bloqueadas não consomem a cota por IP nem a global (F04).
- **F5 zera o controle** → o strike fica no IP, não na conversa. Três conversas encerradas por abuso em 7 dias bloqueiam o IP por 7 dias, e a página mostra o bloqueio já ao carregar (F04, F06).
- **Sem saída amigável** → um status próprio para o encerramento por abuso, uma despedida fixa e gentil que fica na tela e uma interface que trava o envio e mostra o bloqueio sem o prefixo "Erro:" (F02, F05).

O diferencial é que nada disso depende de o modelo julgar o lead. Repetição, mensagem sem letras nem números e turno sem avanço de etapa são decididos por regras determinísticas, testadas sem chamar a API; a etapa do funil já é decidida pelo código. O único julgamento do LLM, o texto sem sentido, reaproveita a chamada de análise que já existe, sem chamada extra.

## 3. Target Audience

### Primary Users

**Visitante legítimo da demonstração**
- Recrutador, cliente em potencial ou desenvolvedor que abre a demo pelo link do README para ver o funil funcionando.
- Testa os desfechos sugeridos no README (motivo forte, motivo vago, data de nascimento no lugar da idade, perguntar por que o agente quer a idade). Às vezes erra a digitação ou faz uma pergunta fora do roteiro.
- Precisa que um ou dois desvios seguidos não encerrem a conversa e que a demo não esteja fora do ar por cota esgotada.

**Visitante que só quer zoar**
- Abre a demo para testar os limites do bot: repete a mesma resposta, manda emojis ou bate no teclado ("asdasidjasjh").
- Quando percebe uma regra, se adapta: intercala um "oi" entre as mensagens ruins ou conversa fora do assunto sem nunca responder o que o agente pede.
- Recarrega a página para recomeçar quando a conversa trava ou é encerrada.
- Não pretende completar o funil, e cada mensagem dele gasta crédito do dono.

**Dono da demonstração**
- Autor do projeto. Paga o crédito da OpenAI, e a demo é publicada na Vercel a cada merge.
- Configura os limites por variável de ambiente, lê os logs da Vercel para entender os bloqueios (o plano Hobby guarda cerca de 1 h de logs de runtime) e responde pelo email de contato a quem foi bloqueado por engano.
- Precisa que o custo por visitante tenha teto e que as regras possam ser explicadas no README do portfólio.

### Behavioral Profile

- Usam a interface de teste no navegador, sem cadastro, com um telefone fictício gerado a cada carregamento.
- Mandam mensagens curtas: no funil feliz, o lead manda 3 ou 4 mensagens.
- Entendem só o que aparece na tela. Não veem etapas do funil nem contadores.
- Esperam resposta em poucos segundos e reagem a travamentos recarregando a página.

## 4. Objectives

### Product Objectives

1. **Encerrar** a conversa abusiva no 3º turno ruim seguido da mesma etapa ou no 6º turno seguido sem avanço de etapa, seja qual for o ritmo das mensagens.
2. **Eliminar** o gasto de LLM no turno de encerramento e limitar o gasto total de um IP insistente.
3. **Preservar** a cota global de 300 mensagens por dia para os visitantes legítimos.
4. **Proteger** o visitante legítimo de encerramentos indevidos.
5. **Comunicar** o encerramento e o bloqueio com mensagens amigáveis em português, que ficam na tela.

### Success Metrics

1. **Encerrar:** 100% dos cenários de teste com 3 mensagens ruins seguidas na mesma etapa terminam com status `abuse` no 3º turno ruim. A regra não usa tempo, então o intervalo entre as mensagens não muda o resultado. No caso registrado em 04/12/2026, o encerramento acontece na 3ª repetição processada. 100% dos cenários com 6 turnos seguidos sem avanço de etapa, inclusive os que intercalam mensagens válidas ou só têm mensagens fora do assunto, terminam com status `abuse` no 6º turno. Medição: testes unitários do serviço de conversas, com o LLM mockado.
2. **Eliminar:** 0 chamadas de chat no turno de encerramento decidido pelo código e no máximo 1 (a análise) quando a decisão vem do texto sem sentido ou do turno sem avanço. 0 chamadas ao LLM em qualquer requisição de IP bloqueado. Medição: contagem das chamadas aos mocks do LLM nos testes.
3. **Preservar:** 0 incrementos nos contadores por minuto, por dia e global em requisições de IP bloqueado. Um IP que insiste no padrão de abuso é bloqueado no 3º encerramento. No caso registrado, isso dá cerca de 15 mensagens processadas (3 conversas de 5 mensagens), contra até 60 por dia hoje. Um IP que intercala mensagens válidas ou só fala fora do assunto é bloqueado depois de cerca de 18 mensagens processadas (3 conversas de 6). O IP que avança a etapa para escapar dos encerramentos continua com o teto atual de 60 mensagens por dia. Medição: testes do guard, com o contador mockado, e teste do serviço com 3 conversas encerradas por turnos sem avanço.
4. **Proteger:** 0 encerramentos nos 4 cenários do README, em conversas com 1 ou 2 mensagens ruins seguidas intercaladas com respostas válidas e em conversas com até 5 turnos seguidos sem avanço de etapa. Medição: testes do serviço, com o LLM mockado.
5. **Comunicar:** 100% dos encerramentos e bloqueios exibem o texto definido neste PRD, sem o prefixo "Erro:", e o campo de mensagem fica desabilitado depois que a requisição termina. Medição: verificação manual na interface, rodando local com `DEMO_MODE=1`, antes do merge.

## 5. User Stories

### F01. Classificação de mensagens ruins no código
- Como o sistema, quero marcar como repetição a mensagem do lead igual à anterior dele, ignorando maiúsculas, espaços e pontuação nas pontas, para que repetir a mesma resposta conte como mensagem ruim sem chamar o LLM.
- Como o sistema, quero marcar como "sem texto" a mensagem que não tem nenhuma letra nem número (só emoji ou símbolos), para que "😀😀" e "(*&%" contem como mensagem ruim sem chamar o LLM.
- Como visitante legítimo, quero que "35" e "35 anos" não sejam tratados como repetição um do outro, para que reformular a resposta não conte contra mim.

### F02. Sequência de mensagens ruins e encerramento por abuso
- Como o sistema, quero contar as mensagens ruins seguidas do lead na etapa atual e zerar a contagem quando chega uma mensagem válida ou a etapa avança, para encerrar só quem insiste.
- Como o sistema, quero encerrar a conversa na 3ª mensagem ruim seguida, gravando o status `abuse` e uma despedida fixa, sem chamar o LLM, para não gastar crédito com quem está zoando.
- Como visitante legítimo, quero poder fazer uma ou duas perguntas seguidas fora do roteiro sem que a conversa acabe.
- Como visitante que só quer zoar, quero receber uma despedida gentil que diga que a conversa acabou e como recomeçar.
- Como dono da demonstração, quero um log a cada encerramento, com a conversa, a etapa e a regra que disparou, para entender os casos sem ler o conteúdo das mensagens.

### F03. Detecção de texto sem sentido na análise
- Como o sistema, quero que a chamada de análise, que já roda a cada turno, diga se a mensagem é texto sem sentido ("asdasidjasjh", "(*usadl"), para contar esse caso como mensagem ruim sem uma chamada extra.
- Como o sistema, quero pular a geração de resposta quando o texto sem sentido completa a sequência de mensagens ruins, para que esse turno custe só a chamada de análise.
- Como visitante legítimo, quero que nomes, números, respostas curtas, perguntas e erros de digitação nunca sejam tratados como texto sem sentido.

### F04. Strikes por IP e bloqueio de 7 dias
- Como o sistema, quero registrar um strike para o IP a cada conversa encerrada por abuso no modo demonstração, para que recarregar a página não zere o controle.
- Como o sistema, quero bloquear o IP por 7 dias no 3º strike em 7 dias, para dar teto ao gasto de um visitante insistente.
- Como o sistema, quero checar o bloqueio antes de qualquer contador de uso, para que tentativas bloqueadas não consumam a cota de ninguém.
- Como visitante bloqueado por engano (rede compartilhada), quero ver um email de contato na mensagem de bloqueio, para pedir a liberação.
- Como dono da demonstração, quero configurar por variável de ambiente o número de strikes, a duração do bloqueio e o email de contato, sem mexer no código.

### F05. Encerramento e bloqueio na interface de teste
- Como visitante, quero que a despedida fique no chat e o campo de mensagem trave quando a conversa é encerrada por abuso, para entender que aquela conversa acabou.
- Como visitante, quero ver "Encerrada por abuso" no status da conversa e poder clicar em "Nova conversa" para recomeçar.
- Como visitante bloqueado, quero ver a mensagem de bloqueio como aviso, sem o prefixo "Erro:", com o envio e o botão "Nova conversa" travados.

### F06. Bloqueio visível ao recarregar a página
- Como visitante bloqueado, quero ver a mensagem de bloqueio assim que a página carrega, sem precisar mandar uma mensagem para descobrir.
- Como o sistema, quero que a consulta de bloqueio não conte nos limites de uso nem dependa das chaves dos provedores, para que recarregar a página não gaste cota.
- Como visitante não bloqueado, quero que a página funcione normalmente mesmo se a consulta de bloqueio falhar.

### F07. Encerramento por turnos sem avanço
- Como o sistema, quero contar os turnos seguidos em que a etapa do funil não avança, sem olhar o conteúdo da mensagem, para que intercalar mensagens válidas ou conversar fora do assunto não escape do encerramento.
- Como o sistema, quero encerrar a conversa no 6º turno seguido sem avanço logo depois da análise, sem chamar a geração de resposta, para que esse turno custe só 1 chamada de chat.
- Como o sistema, quero que esse encerramento seja um encerramento por abuso como o de F02, com a mesma despedida e o mesmo strike, para que trocar de tática não mude o resultado.
- Como visitante legítimo, quero poder fazer até 5 perguntas ou comentários seguidos sem responder o que o agente pediu, sem que a conversa acabe.
- Como dono da demonstração, quero configurar o número de turnos por variável de ambiente e ver no log quando um encerramento veio dessa regra.

## 6. Functionalities

### F01. Classificação de mensagens ruins no código

**Provides:**
- Classificação de cada mensagem do lead: válida, repetição ou sem texto (used by F02)

**Capabilities:**
- É uma função pura, sem acesso ao banco nem ao LLM. Recebe o conteúdo da mensagem nova e o conteúdo da mensagem anterior do lead na mesma conversa (ou nenhum, na primeira mensagem). Devolve `repetition`, `no_text` ou válida.
- Antes de comparar, as duas mensagens são normalizadas:
  - normalização Unicode NFC;
  - remoção dos espaços nas pontas;
  - conversão para minúsculas;
  - espaços internos repetidos viram um só;
  - remoção da pontuação nas pontas (`.`, `,`, `!`, `?`, `…`, `;`, `:`).
- **Repetição:** a mensagem normalizada é igual à mensagem anterior do lead normalizada, mesmo que a anterior seja de outra etapa. No caso registrado, o 1º "35" depois da idade já conta como repetição.
- **Sem texto:** a mensagem não tem nenhum caractere de letra nem de número, em qualquer alfabeto (classes Unicode de letra e de número). Exemplos: "😀", "👍👍👍", "(*&%", "???", "...".
- Quando as duas regras valem, a classificação é `no_text` (por exemplo, "😀" depois de "😀").
- Não são ruins: "35", "35 anos" depois de "35", "Renato", "sim", "Por que precisa da minha idade?", "R$ 500 mil".
- O conteúdo já chega validado pela API: não vazio e com até 500 caracteres.

**Experience:**
- Não tem interface. Roda para toda mensagem recebida numa conversa ativa, antes de qualquer chamada ao LLM, e o resultado só é usado por F02.

### F02. Sequência de mensagens ruins e encerramento por abuso

**Consumes:**
- F01: classificação de cada mensagem do lead (válida, repetição ou sem texto)

**Provides:**
- Sequência atual de mensagens ruins da conversa e limite configurado (used by F03)
- Encerramento por abuso (status, despedida fixa, data de encerramento), que emite o evento de encerramento por abuso (used by F03, F07)
- Evento de encerramento por abuso: id da conversa e momento do encerramento (used by F04)
- Resposta do encerramento: status `abuse`, etapa atual e despedida fixa, no mesmo formato da resposta de mensagem (used by F05)

**Capabilities:**
- **Dados novos:** o status da conversa ganha o valor `abuse`, e cada conversa ganha um contador da sequência de mensagens ruins (inteiro, começa em 0).
  - Uma migration aditiva cria os dois, e as conversas existentes ficam com sequência 0.
  - A migration é aplicada na Neon antes do merge, como manda o passo de deploy do README.
- **Limite:** a sequência encerra a conversa ao chegar em `ABUSE_BAD_STREAK` (padrão 3). Um valor que não seja inteiro, ou que seja menor que 1, cai no padrão, como nos limites atuais.
- **Regras da sequência**, avaliadas a cada mensagem do lead numa conversa ativa:
  - mensagem ruim, segundo F01 ou F03, soma 1;
  - mensagem válida zera a sequência;
  - se a etapa do funil avançou no turno, a sequência zera, mesmo que a mensagem tenha sido classificada como ruim, porque o agente aproveitou a mensagem;
  - a sequência só é gravada quando o turno termina sem erro.
- **Encerramento decidido pelo código:** se F01 classifica a mensagem como ruim e a sequência atual + 1 alcança o limite, o encerramento acontece antes de chamar o agente. O turno faz 0 chamadas ao LLM.
- **Encerramento decidido pela análise:** ver F03 (texto sem sentido) e F07 (turnos sem avanço). Nesse turno há 1 chamada (a análise), e a geração de resposta não é chamada.
- **Abaixo do limite:** a mensagem ruim segue o fluxo normal. O agente responde como hoje, e a sequência é gravada.
- **Gravação do encerramento:** de uma vez, a conversa recebe:
  - status `abuse`;
  - a etapa em que estava, que não muda;
  - `finishedAt` e `lastActivity` com o momento atual;
  - a despedida fixa, gravada no histórico como mensagem do assistente.
- **Despedida fixa**, sem LLM:
  > Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊
  >
  > Quando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!
- **Resposta:** 200, no formato atual. `type` e `content` trazem a despedida, e `conversation` traz o telefone, o status `abuse`, a etapa e as variáveis já coletadas.
- **Depois do encerramento:**
  - nova mensagem recebe 409 com a mensagem atual de conversa encerrada, sem ser gravada e sem chamar o LLM, como já acontece com `qualified` e `rejected`;
  - a expiração por inatividade não altera uma conversa `abuse`;
  - a consulta de status da conversa devolve `abuse` normalmente.
- **Ambientes:** o detector vale em qualquer ambiente, com ou sem `DEMO_MODE`.
- **Log:** `console.warn` a cada encerramento, com o id da conversa, a etapa, a regra que disparou (`repetition`, `no_text`, `gibberish` ou `no_progress`) e o tamanho da sequência (`streak=<n>`). No encerramento por `no_progress`, o campo é o de F07. O conteúdo das mensagens nunca vai para o log.
- **Documentação:**
  - README: a regra entra na seção de proteção e em "Funcionalidades", `ABUSE_BAD_STREAK` entra na tabela de variáveis e o status `abuse` entra no fluxo da requisição;
  - CHANGELOG: entrada em `[Unreleased]`.

**Experience:**
1. O lead manda uma mensagem numa conversa ativa.
2. A API grava a mensagem, carrega a mensagem anterior do lead e chama F01.
3. Se a mensagem é ruim e completa a sequência, a API encerra a conversa e devolve a despedida, sem chamar o agente.
4. Senão, o agente roda como hoje (e F03 ou F07 podem encerrar depois da análise). A sequência é atualizada: soma 1 para mensagem ruim e zera para mensagem válida ou etapa que avançou.
5. Novas mensagens para a conversa encerrada recebem 409.

No caso registrado em 04/12/2026, a sequência fica assim:
1. "Renato": válida.
2. "35": válida, e o funil avança para o motivo.
3. "35": repetição, sequência 1, o agente responde.
4. "35": repetição, sequência 2, o agente responde.
5. "35": repetição, sequência 3, a conversa é encerrada sem chamar o LLM.

**Error Handling:**
- **Falha do banco ao gravar o encerramento:** responde 500, como as outras falhas internas, e não chama o LLM. A mensagem do lead já gravada permanece e a sequência não muda, então a próxima mensagem ruim tenta encerrar de novo.
- **Falha do provedor de IA num turno abaixo do limite:** o erro é traduzido como hoje (429 ou 503) e a sequência não é gravada. O turno não conta.
- **Duas mensagens simultâneas na mesma conversa:** o incremento da sequência é atômico no banco, para que nenhuma mensagem ruim se perca.
- **Mensagem para conversa já encerrada por abuso:** responde 409 com "Esta conversa já foi encerrada e não aceita novas mensagens.", sem gravar a mensagem e sem chamar o LLM.

### F03. Detecção de texto sem sentido na análise

**Consumes:**
- F02: sequência atual de mensagens ruins da conversa, limite configurado e o encerramento por abuso
- F07: ponto de encerramento depois da análise (o grafo termina o turno sem chamar a geração de resposta) e o contador de turnos sem avanço do turno

**Capabilities:**
- O JSON pedido pela chamada de análise ganha um campo booleano de texto sem sentido (ex.: `gibberish`). Não há chamada nova ao LLM: a análise continua sendo a única chamada antes da resposta.
- O prompt define o critério: o campo só é verdadeiro quando a mensagem não forma palavras reconhecíveis em nenhuma língua, como teclado batido ou letras aleatórias.
  - Exemplos verdadeiros: "asdasidjasjh", "(*usadl", "qwertyuiop", "jdjdjdjd".
  - Exemplos falsos: nomes ("Renato", "Xu"), números ("35"), respostas curtas ("sim", "não sei", "ok"), perguntas, mensagens fora do assunto, palavrões e erros de digitação ("qero sai do alugel").
- Campo ausente, valor não booleano ou JSON inválido contam como falso. Uma falha de parsing nunca encerra a conversa por texto sem sentido; o turno continua contando como turno sem avanço em F07.
- Da mensagem marcada como sem sentido não se extrai nome, idade nem motivo.
- Uma mensagem que F01 já classificou como ruim não conta de novo: cada mensagem soma no máximo 1 à sequência.
- Se a mensagem é sem sentido e a sequência atual + 1 alcança o limite, o grafo termina o turno sem chamar a geração de resposta, no mesmo ponto de encerramento criado por F07, e F02 aplica o encerramento com a regra `gibberish`.
- **Precedência sobre F07:** se no mesmo turno a mensagem sem sentido completa a sequência e o contador de turnos sem avanço de F07 alcança o limite, há um só encerramento e um só strike, com a regra `gibberish`. O log traz `streak=<n>`, e o contador de F07 é gravado com o valor que alcançou o limite.
- Abaixo do limite, a mensagem sem sentido soma 1 à sequência e o agente responde normalmente, com as 2 chamadas de hoje.
- Um turno que não encerra a conversa e não termina numa falha da consulta ao Pinecone continua fazendo exatamente 2 chamadas de chat. O turno em que a consulta falha faz 1 (a análise), como hoje.

**Experience:**
- Até a 3ª mensagem sem sentido seguida, o visitante não percebe diferença. As duas primeiras recebem resposta do agente pedindo a informação da etapa, e a terceira recebe a despedida fixa de F02.
- Exemplo, na etapa do motivo:
  1. "asdasidjasjh": a análise marca, sequência 1, o agente responde.
  2. "😀": F01 marca, sequência 2, o agente responde.
  3. "(*usadl": a análise marca, sequência 3, a conversa é encerrada com 1 chamada no turno.

### F04. Strikes por IP e bloqueio de 7 dias

**Consumes:**
- F02: evento de encerramento por abuso (id da conversa e momento do encerramento)

**Provides:**
- Sinal de IP bloqueado (`ipBlocked`) e mensagem de bloqueio na resposta do encerramento que gerou o 3º strike; resposta 403 com a mensagem de bloqueio nos envios seguintes (used by F05)
- Situação de bloqueio do IP (bloqueado ou não, momento do bloqueio, duração) e mensagem de bloqueio (used by F06)

**Capabilities:**
- **Só no modo demonstração:** vale só com `DEMO_MODE=1`, como os limites atuais. Sem o modo demonstração, F02 continua encerrando conversas, mas nenhum strike é registrado e nenhum IP é bloqueado.
- **Identificação do IP:** pelo mesmo hash SHA-256 de 16 caracteres que o guard de proteção já usa. O IP em texto nunca é gravado nem vai para o log.
- **Registro:** cada encerramento por abuso registra 1 strike para o IP da requisição, qualquer que seja a regra que disparou (`repetition`, `no_text`, `gibberish` ou `no_progress`). Strikes e bloqueios ficam na tabela `usage_counters`, sem migration.
- **Regra do bloqueio:**
  - `ABUSE_STRIKES_TO_BLOCK` strikes (padrão 3) nos últimos `ABUSE_BLOCK_DAYS` dias (padrão 7) bloqueiam o IP;
  - o bloqueio dura `ABUSE_BLOCK_DAYS` dias, contados do strike que completou o limite;
  - valores inválidos caem no padrão;
  - quando o bloqueio termina, os strikes anteriores a ele deixam de contar.
- **Limpeza:** a limpeza diária de contadores (`purgeOlderThanDays(2)`) não apaga strikes nem bloqueios com menos de `ABUSE_BLOCK_DAYS` dias.
- **IP não identificado:** quando o IP é `unknown`, nenhum strike é registrado, para não bloquear de uma vez todos os visitantes sem IP.
- **Ordem no guard:** chaves dos provedores → `DEMO_MODE` → bloqueio do IP → limite por minuto → limite por dia → limite global. A requisição de IP bloqueado responde 403 sem incrementar nenhum contador e sem chegar ao serviço.
- **Mensagem de bloqueio**, com o mesmo texto na resposta do 3º strike, no 403 e em F06:
  > Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏
  >
  > Se acha que foi um engano, fale comigo em {CONTACT_EMAIL}.
  >
  > Obrigada pela compreensão!
- **Email de contato:** `CONTACT_EMAIL` vem de variável de ambiente, fora do código do repositório público. Sem a variável, a linha "Se acha que foi um engano..." some, e o resto do texto fica igual.
- **Resposta do 3º strike:** é a resposta de F02 (200, com a despedida) acrescida de `ipBlocked: true` e de `blockMessage`, com a mensagem de bloqueio. Nos encerramentos sem bloqueio, esses campos não aparecem.
- **Logs:** `console.warn` a cada strike (hash do IP, número de strikes na janela, id da conversa) e a cada bloqueio (hash do IP, momento, duração em dias).
- **Desbloqueio manual:** apagar da `usage_counters` os registros de strike e de bloqueio daquele hash. O README documenta o comando.
- **Documentação:**
  - README: a regra entra na seção de proteção, o 403 entra na tabela de status HTTP e `ABUSE_STRIKES_TO_BLOCK`, `ABUSE_BLOCK_DAYS` e `CONTACT_EMAIL` entram na tabela de variáveis;
  - CHANGELOG: entrada em `[Unreleased]`.

**Experience:**
1. O visitante tem a 1ª conversa encerrada por abuso e vê a despedida (strike 1).
2. Recarrega a página, recebe um telefone novo, tem a 2ª conversa encerrada e vê a despedida (strike 2).
3. Recarrega de novo e tem a 3ª conversa encerrada. Vê a despedida e, logo abaixo, a mensagem de bloqueio (strike 3 e bloqueio).
4. Durante 7 dias, qualquer envio daquele IP recebe 403 com a mensagem de bloqueio, e a página já mostra o bloqueio ao carregar (F06).
5. Depois de 7 dias, o IP volta a usar a demo com 0 strikes.

**Error Handling:**
- **Falha ao gravar o strike:** o encerramento de F02 é mantido e a resposta sai normalmente, sem `ipBlocked`. Fica registrado um `console.error` com o hash do IP e o id da conversa.
- **Falha ao ler o bloqueio no guard:** mesmo comportamento das falhas dos contadores atuais: a requisição falha com erro interno, e nenhuma chamada ao LLM é feita.
- **IP não identificado:** sem strike e sem bloqueio. O encerramento por conversa continua valendo.
- **Rede compartilhada bloqueada por engano (empresa, CGNAT):** a mensagem mostra o email de contato, e o dono desbloqueia apagando os registros do hash, como descreve o README.
- **Bloqueio apagado antes do prazo pela limpeza diária:** não pode acontecer. Um teste garante que a limpeza preserva os registros de strike e de bloqueio com menos de `ABUSE_BLOCK_DAYS` dias.

### F05. Encerramento e bloqueio na interface de teste

**Consumes:**
- F02: resposta do encerramento (status `abuse`, etapa atual e despedida fixa)
- F04: sinal de IP bloqueado (`ipBlocked`) e mensagem de bloqueio na resposta do encerramento; resposta 403 com a mensagem de bloqueio

**Provides:**
- Estado visual de bloqueio: aviso de bloqueio no chat, com o campo de mensagem, o botão "Enviar" e o botão "Nova conversa" desabilitados (used by F06)

**Capabilities:**
- O status `abuse` aparece como "Encerrada por abuso" no selo do cabeçalho e no painel "Informações da Conversa". O selo ganha um estilo próprio.
- A interface tem três estados:
  - **Ativa:** como hoje.
  - **Encerrada por abuso:** o campo de mensagem e o botão "Enviar" ficam desabilitados, com o placeholder "Conversa encerrada. Clique em “Nova conversa” para recomeçar.". O botão "Nova conversa" continua habilitado.
  - **Bloqueada:** o campo de mensagem e os botões "Enviar" e "Nova conversa" ficam desabilitados, com o placeholder "Acesso bloqueado.". O botão "Verificar Status" continua habilitado.
- O fim de uma requisição, com sucesso ou com erro, não reabilita os controles dos estados encerrada e bloqueada.
- O aviso de bloqueio usa um estilo de aviso próprio, diferente do de erro, e nunca leva o prefixo "Erro:".
- Os demais erros (limite por minuto, por dia e global, cota do provedor, 409, 410) continuam aparecendo como hoje, com "Erro:".

**Experience:**
1. **Encerramento (strike 1 ou 2):** a despedida aparece como mensagem do assistente, o selo e o painel mostram "Encerrada por abuso", e o campo trava com o placeholder de conversa encerrada. Clicar em "Nova conversa" gera outro telefone, limpa o chat e volta ao estado ativa.
2. **Encerramento com bloqueio (strike 3):** a despedida aparece como mensagem do assistente, com o aviso de bloqueio logo abaixo, e a interface passa ao estado bloqueada.
3. **Envio recusado com 403:** a mensagem que o visitante digitou continua no chat, o aviso de bloqueio aparece logo abaixo e a interface passa ao estado bloqueada.

### F06. Bloqueio visível ao recarregar a página

**Consumes:**
- F04: situação de bloqueio do IP (bloqueado ou não) e mensagem de bloqueio
- F05: estado visual de bloqueio

**Capabilities:**
- Um endpoint de leitura (ex.: `GET /demo/access`) devolve `blocked` (verdadeiro ou falso) e, quando o IP está bloqueado, `message` com a mensagem de bloqueio de F04.
- O endpoint não passa pelo guard de mensagens: não incrementa nenhum contador, não exige as chaves dos provedores e não chama o LLM.
- Sem `DEMO_MODE=1`, o endpoint devolve sempre `blocked: false`.
- A interface chama o endpoint uma vez ao carregar, com tempo limite de 5 segundos. Falha de rede, erro HTTP ou tempo esgotado contam como não bloqueado: a página funciona, e o guard continua recusando os envios com 403.

**Experience:**
1. O visitante bloqueado recarrega a página.
2. Antes de ele digitar qualquer coisa, o chat mostra o aviso de bloqueio e a interface entra no estado bloqueada de F05.
3. O visitante não bloqueado não vê diferença: a página carrega como hoje.

### F07. Encerramento por turnos sem avanço

**Consumes:**
- F02: encerramento por abuso (status, despedida fixa, data de encerramento), que emite o evento de encerramento por abuso

**Provides:**
- Ponto de encerramento depois da análise (o grafo termina o turno sem chamar a geração de resposta) e o contador de turnos sem avanço do turno (used by F03)

**Capabilities:**
- **Dados novos:** cada conversa ganha um contador de turnos seguidos sem avanço de etapa (inteiro, começa em 0), separado da sequência de mensagens ruins de F02.
  - Uma migration aditiva cria o contador, e as conversas existentes ficam com 0.
  - A migration é aplicada na Neon antes do merge, como manda o passo de deploy do README.
- **Limite:** o contador encerra a conversa ao chegar em `ABUSE_NO_PROGRESS_TURNS` (padrão 6). A leitura é a mesma de `ABUSE_BAD_STREAK`: espaços nas pontas são ignorados, e um valor que não seja inteiro decimal maior ou igual a 1 (por exemplo `abc`, `0`, `-2`, `2.5`, vazio, `1e2` ou `0x5`) cai no padrão.
- **Avanço de etapa:** a etapa do funil no fim do turno é diferente da etapa no início. A etapa continua sendo decidida pelo código, a partir dos dados extraídos pela análise.
- **Regras do contador**, avaliadas a cada mensagem do lead numa conversa ativa:
  - turno que termina sem avanço de etapa soma 1, qualquer que seja a mensagem: válida, ruim, fora do assunto, cumprimento ou pergunta;
  - turno com avanço de etapa zera o contador;
  - a primeira mensagem da conversa conta como qualquer outra;
  - o contador só é gravado quando o turno termina sem erro, e o incremento é atômico no banco;
  - turno em que a consulta ao Pinecone falha (o aviso técnico de hoje, sem decisão de qualificação) não soma nem zera;
  - turno em que a análise falha por motivo que não é do provedor (JSON inválido, resposta sem JSON) conta como turno sem avanço. Abaixo do limite, segue como hoje, com a resposta do agente e 2 chamadas; se é o turno que alcança o limite, o encerramento tem precedência e o turno encerra com 1 chamada, como qualquer outro.
- **Risco aceito na falha da análise:** um defeito do modelo pode somar no contador de um lead legítimo. A tolerância de 5 turnos mitiga esse risco. Não contar esse turno abriria uma fuga: quem forçasse uma resposta sem JSON por injeção de prompt nunca seria encerrado.
- **Sinal de falha do Pinecone:** hoje a falha da consulta devolve só a qualificação nula e o aviso técnico como resposta, sem sinal explícito no estado do grafo. A qualificação nula se confunde com "ainda não decidido" quando o serviço junta o resultado do grafo com o estado anterior. F07 acrescenta ao estado do grafo um sinal de que a consulta ao Pinecone falhou, e é por ele que o contador deixa de somar ou zerar nesse turno. Nesse turno, a sequência de F02 segue o comportamento atual: soma com mensagem ruim e zera com mensagem válida.
- **Sequência de mensagens ruins:** não muda. Continua com as regras de F02: soma com mensagem ruim e zera com mensagem válida ou etapa que avançou.
- **Momento do encerramento:** depois da análise, do cálculo da etapa e da validação, antes da geração de resposta. O turno encerra quando três condições valem juntas: a etapa calculada é igual à do início do turno, o roteamento depois da validação não é a consulta ao Pinecone e o contador + 1 alcança o limite. Aí o grafo termina o turno sem chamar a geração de resposta, e a conversa encerra pelo encerramento de F02 com a regra `no_progress`. O turno faz 1 chamada de chat (a análise).
- **Turno que vai ao Pinecone:** o roteamento vai à consulta ao Pinecone sempre que a etapa é a do motivo e há motivo gravado, inclusive um motivo vindo do banco, de um turno anterior. Depois de uma falha do Pinecone, por exemplo, até um "oi" volta a consultar. Esse turno nunca é encerrado por F07: se a consulta decide, a conversa termina em `qualified` ou `rejected`; se falha, o contador não muda.
- **Dados que o grafo recebe:** o serviço passa ao grafo a etapa do início do turno, o contador atual e o limite configurado. A camada do agente não lê a configuração de conversas nem acessa o banco; a decisão de encerrar volta ao serviço, que grava.
- **Precedência:** o encerramento decidido pelo código em F02 acontece antes do agente, então esse turno nem chega a F07, e o contador de turnos sem avanço não muda nessa gravação. A precedência sobre o texto sem sentido fica em F03, que é construída depois de F07. Em qualquer caso há um só encerramento e um só strike por turno.
- **Abaixo do limite:** o agente responde como hoje, com as 2 chamadas de chat, e o contador é gravado.
- **Encerramento:** é o mesmo de F02. A conversa recebe status `abuse`, mantém a etapa, recebe `finishedAt` e `lastActivity` com o momento atual e a despedida fixa de F02 no histórico, como mensagem do assistente. A resposta é a de F02: 200, com a despedida em `content` e o status `abuse` em `conversation`.
- **Valores gravados no encerramento por `no_progress`:** o contador de turnos sem avanço recebe o valor que alcançou o limite (6, no padrão), e a sequência de mensagens ruins recebe o valor calculado no turno pelas regras de F02. Os dados que a análise extraiu nesse turno não são gravados, e isso é aceito, porque a conversa está encerrada e a etapa não avançou.
- **Evento de encerramento:** é o de F02, com o id da conversa, a etapa, o momento e a regra `no_progress`, e leva também o número de turnos sem avanço. F04 usa só o id da conversa e o momento.
- **Strike:** com `DEMO_MODE=1`, o encerramento gera 1 strike para o IP, como qualquer encerramento por abuso (F04).
- **Depois do encerramento:** valem as regras de F02 (409 para novas mensagens, sem gravar e sem chamar o LLM).
- **Ambientes:** a regra vale em qualquer ambiente, com ou sem `DEMO_MODE`.
- **Log:** a mesma linha de `console.warn` do encerramento de F02, com `rule=no_progress` e `turns=<n>` (o número de turnos sem avanço) no lugar de `streak=<n>`. Exemplo: `Conversa encerrada por abuso conversationId=<id> funnelStep=collect_name rule=no_progress turns=6`. O campo `streak` não aparece nessa linha, e o conteúdo das mensagens nunca vai para o log.
- **Documentação:**
  - README: a regra entra na seção de proteção e em "Funcionalidades", e `ABUSE_NO_PROGRESS_TURNS` entra na tabela de variáveis;
  - CHANGELOG: entrada em `[Unreleased]`.

**Experience:**
- Até o 5º turno seguido sem avanço, o visitante não percebe diferença: o agente responde e pede a informação da etapa. No 6º, recebe a despedida fixa de F02.
- Exemplo, na etapa do nome, o caso registrado:
  1. "oi": sem avanço, contador 1, o agente responde.
  2. "1oy2io15": sem avanço, contador 2, o agente responde.
  3. "oi": sem avanço, contador 3, o agente responde.
  4. "1o2i6u1": sem avanço, contador 4, o agente responde.
  5. "1o5uio1u": sem avanço, contador 5, o agente responde.
  6. "tudo bem?": sem avanço, contador 6, a conversa é encerrada logo depois da análise, com 1 chamada no turno.
  - Quando F03 estiver pronta, as mensagens 2, 4 e 5 também somam na sequência de mensagens ruins (1, zera, 1, 2), que não chega a 3. O resultado não muda: encerramento no 6º turno com a regra `no_progress`.
- Exemplo do visitante legítimo:
  1. "Oi": contador 1.
  2. "Como funciona o financiamento?": contador 2.
  3. "Vocês trabalham com quais bancos?": contador 3.
  4. "Renato": a etapa avança para a idade, e o contador zera.

**Error Handling:**
- **Falha do banco ao gravar o encerramento:** responde 500, como as outras falhas internas. A geração de resposta não é chamada, a mensagem do lead já gravada permanece e o contador não muda, então a próxima mensagem sem avanço tenta encerrar de novo.
- **Falha do provedor de IA na análise:** o erro é traduzido como hoje (429 ou 503), e o contador não é gravado. O turno não conta.
- **Falha da análise que não é do provedor (JSON inválido, resposta sem JSON):** o turno soma 1 no contador (risco aceito, ver Capabilities). Abaixo do limite, o agente responde como hoje, com 2 chamadas; no turno que alcança o limite, a conversa encerra com 1 chamada.
- **Falha da consulta ao Pinecone:** o visitante recebe o aviso técnico de hoje, e o contador não soma nem zera.
- **Duas mensagens simultâneas na mesma conversa:** o incremento do contador é atômico no banco, para que nenhum turno se perca.
- **Valor inválido em `ABUSE_NO_PROGRESS_TURNS`:** o limite é 6, sem erro na inicialização.

## 7. Out of Scope

**Erros do provedor de IA**
- O tratamento do crédito esgotado e o log das falhas do provedor ficam fora deste PRD. Foram entregues numa mudança separada (PR #28, 07/12/2026):
  - o `insufficient_quota`, que antes virava 500, responde 503 com aviso de falta de crédito;
  - o log das falhas leva só identificadores do erro (nome, status, código e tipo), sem o texto do provedor nem do lead;
  - o texto "A cota gratuita do provedor de IA foi atingida" foi trocado.

**Limites existentes**
- Mudar os valores padrão dos limites por minuto (6), por dia (60) e global (300).
- Remover o prefixo "Erro:" dos avisos de limite e dos demais erros.

**Defesa contra robôs**
- CAPTCHA, Vercel BotID, impressão digital de navegador e bloqueio por faixa de IP.
- Detecção de abuso distribuído entre vários IPs.

**Operação**
- Tela ou endpoint para desbloquear IP, painel de métricas de abuso e alertas por email ou Slack.

**Conversa**
- Aviso antes do encerramento: o 3º turno ruim e o 6º turno sem avanço encerram sem aviso prévio.
- Despedida ou mensagem de bloqueio geradas pelo LLM.
- Reabrir uma conversa para o mesmo telefone depois do encerramento.
- Tratar como mensagem ruim mensagens fora do assunto, ofensas ou perguntas parecidas mas não idênticas. Só contam como ruins a repetição, a mensagem sem letras nem números e o texto sem sentido. As outras não somam na sequência de mensagens ruins, mas contam como turno sem avanço em F07.
- Contar mensagens ruins ou turnos sem avanço entre etapas diferentes: o avanço de etapa zera a sequência e o contador de turnos sem avanço.
- Mudar a regra que zera a sequência de mensagens ruins: a mensagem válida continua zerando.
- Limite total de mensagens por conversa: o teto vem dos turnos sem avanço, e uma conversa que avança termina em `qualified` ou `rejected`, com no máximo cerca de 18 mensagens (5 turnos sem avanço em cada uma das 3 etapas, mais as 3 respostas que avançam).
- Conversa presa numa falha persistente do Pinecone: os turnos que vão à consulta não contam para F07. Cada um custa 1 chamada de chat (a análise) e recebe o aviso técnico até a consulta voltar a funcionar.
- Atacante que avança a etapa: quem responde o que o agente pede a cada poucos turnos leva a conversa a `qualified` ou `rejected` sem nenhum encerramento por abuso, sem strike, e recomeça. O IP desse visitante continua limitado só pelas 60 mensagens por dia e pela cota global.

**Canais**
- Integração com o WhatsApp real. A regra vale para a API REST e para a interface de teste.

## 8. Dependency Graph

| # | Feature | Priority | Dependencies |
|---|---------|----------|--------------|
| F01 | Classificação de mensagens ruins no código | 1 | None |
| F02 | Sequência de mensagens ruins e encerramento por abuso | 1 | F01 |
| F04 | Strikes por IP e bloqueio de 7 dias | 1 | F02 |
| F05 | Encerramento e bloqueio na interface de teste | 1 | F02, F04 |
| F06 | Bloqueio visível ao recarregar a página | 2 | F04, F05 |
| F07 | Encerramento por turnos sem avanço | 1 | F02 |
| F03 | Detecção de texto sem sentido na análise | 2 | F02, F07 |

### Execution Waves
Funcionalidades da mesma onda podem ser construídas em paralelo. Uma onda só começa depois que todas as funcionalidades das ondas anteriores estão concluídas.

- **Wave 1**: F01
- **Wave 2**: F02
- **Wave 3**: F04, F07
- **Wave 4**: F05, F03
- **Wave 5**: F06

### Priority levels
- **1** = Essencial: o produto não funciona sem ela
- **2** = Importante: acrescenta valor significativo
- **3** = Desejável: melhoria incremental

```mermaid
graph TD
  F01[F01 Classificação] --> F02[F02 Encerramento]
  F02 --> F03[F03 Sem sentido]
  F02 --> F04[F04 Bloqueio IP]
  F02 --> F05[F05 Interface]
  F04 --> F05
  F04 --> F06[F06 Recarga]
  F05 --> F06
  F02 --> F07[F07 Sem avanço]
  F07 --> F03
```

## 9. Acceptance Criteria

### F01. Classificação de mensagens ruins no código
- [ ] "35" com a mensagem anterior "35" → `repetition`.
- [ ] "  Renato " com a anterior "renato" → `repetition`. "35!" com a anterior "35" → `repetition`.
- [ ] "35 anos" com a anterior "35" → válida.
- [ ] "😀", "👍👍👍", "(*&%" e "???" → `no_text`, com ou sem mensagem anterior.
- [ ] "😀" com a anterior "😀" → `no_text`.
- [ ] "35", "Renato", "sim", "Por que precisa da minha idade?" e "R$ 500 mil", sem repetição → válida.
- [ ] Primeira mensagem da conversa (sem anterior), com letras ou números → válida.
- [ ] Os testes da função rodam sem mock de banco nem de LLM.

### F02. Sequência de mensagens ruins e encerramento por abuso
- [ ] Caso registrado ("Renato", "35", "35", "35", "35"): a 5ª mensagem responde 200 com a despedida fixa, status `abuse`, etapa `collect_purchase_reason` e `finishedAt` preenchido. O agente não é chamado nesse turno.
- [ ] Duas mensagens ruins seguidas de uma válida zeram a sequência. Depois disso, só a 3ª mensagem ruim seguida encerra.
- [ ] Uma repetição que faz a etapa avançar zera a sequência.
- [ ] A sequência mista ("35" repetido, "😀", "35" repetido) encerra na 3ª mensagem.
- [ ] As mensagens ruins abaixo do limite recebem resposta do agente, e a sequência é gravada.
- [ ] POST para conversa `abuse` responde 409 com a mensagem de conversa encerrada. A mensagem não é gravada e o agente não é chamado.
- [ ] O GET de status de uma conversa encerrada por abuso devolve `abuse`.
- [ ] Com `ABUSE_BAD_STREAK=5`, a conversa encerra na 5ª mensagem ruim. Com `ABUSE_BAD_STREAK=abc` ou `ABUSE_BAD_STREAK=0`, o limite é 3.
- [ ] Sem `DEMO_MODE`, o encerramento acontece do mesmo jeito.
- [ ] Uma falha do provedor num turno abaixo do limite não altera a sequência gravada.
- [ ] Uma falha do banco ao encerrar responde 500 e não chama o LLM.
- [ ] Os 4 cenários do README (motivo forte → `qualified`, motivo vago → `rejected`, data de nascimento no lugar da idade, uma pergunta sobre a idade) não terminam em `abuse`.
- [ ] O encerramento registra um `console.warn` com o id da conversa, a etapa, a regra e o tamanho da sequência, sem o conteúdo das mensagens.
- [ ] A migration cria o status `abuse` e o contador, e aplica sem erro num banco com conversas existentes (`prisma migrate deploy` local). As conversas existentes ficam com sequência 0.
- [ ] README (proteção, funcionalidades, variáveis, fluxo) e CHANGELOG atualizados.

### F03. Detecção de texto sem sentido na análise
- [ ] Com a sequência em 2 e a análise mockada devolvendo o campo verdadeiro para "asdasidjasjh", o turno encerra com a regra `gibberish`. A análise é chamada 1 vez, e a geração de resposta nenhuma.
- [ ] Com a sequência em 0 e o campo verdadeiro, a sequência vai a 1, a resposta é gerada e nenhum dado é extraído da mensagem.
- [ ] Com o campo ausente, com valor não booleano ou com JSON inválido, e o contador de turnos sem avanço abaixo de (limite − 1), a análise não soma à sequência nem encerra a conversa.
- [ ] Uma mensagem marcada por F01 e pela análise soma 1, não 2.
- [ ] O prompt da análise contém o critério e os exemplos verdadeiros e falsos desta seção.
- [ ] Um turno com mensagem válida que não encerra a conversa nem termina numa falha da consulta ao Pinecone continua fazendo exatamente 2 chamadas de chat.
- [ ] Com a sequência em 2 e o contador de turnos sem avanço de F07 em 5, uma mensagem marcada como sem sentido encerra uma vez só, com a regra `gibberish`, 1 chamada de chat, `streak=3` no log e o contador gravado em 6. Com `DEMO_MODE=1`, gera 1 strike, não 2.
- [ ] A sequência "oi", "1oy2io15", "oi", "1o2i6u1", "1o5uio1u", "tudo bem?", com as mensagens de letras aleatórias marcadas como sem sentido, ainda encerra no 6º turno com a regra `no_progress` (sequência 1, 0, 1, 2 nos turnos 2 a 5).

### F04. Strikes por IP e bloqueio de 7 dias
- [ ] Com `DEMO_MODE=1`, o 1º e o 2º encerramentos do mesmo IP registram 1 e 2 strikes, sem `ipBlocked` na resposta.
- [ ] O strike vem do evento de encerramento de F02 e não depende da regra: eventos de encerramento com as regras `repetition` e `no_text`, e eventos sintéticos com `gibberish` e `no_progress` (regras que nascem em F03 e F07), geram 1 strike cada. A prova com encerramentos reais por `no_progress` está na integração F07 → F04.
- [ ] A mensagem de bloqueio começa com "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏".
- [ ] O 3º encerramento em 7 dias responde 200 com a despedida, `ipBlocked: true` e `blockMessage`.
- [ ] Depois do bloqueio, POST do mesmo IP responde 403 com a mensagem de bloqueio. Os contadores por minuto, por dia e global não mudam, e o serviço não é chamado.
- [ ] Outro IP continua sendo atendido normalmente.
- [ ] Com o relógio 7 dias depois do bloqueio, o POST do mesmo IP é aceito e os strikes antigos não contam.
- [ ] Strikes nos dias 1 e 2 e outro no dia 9 não bloqueiam.
- [ ] `purgeOlderThanDays(2)` preserva um bloqueio criado 3 dias antes e um strike de 5 dias atrás.
- [ ] Sem `DEMO_MODE`, nenhum strike é registrado e nenhum IP é bloqueado.
- [ ] Com IP `unknown`, a conversa é encerrada e nenhum strike é registrado.
- [ ] Com `CONTACT_EMAIL` definido, a mensagem contém "Se acha que foi um engano, fale comigo em" seguido do email. Sem a variável, essa linha não aparece, e o resto do texto é idêntico.
- [ ] Com `ABUSE_STRIKES_TO_BLOCK=2`, o IP é bloqueado no 2º strike. Com `ABUSE_BLOCK_DAYS=1`, é liberado depois de 1 dia. Com valores inválidos, valem 3 e 7.
- [ ] Se a gravação do strike falha, a resposta do encerramento sai com 200 e a despedida, sem `ipBlocked`, e há um `console.error`.
- [ ] Strikes e bloqueios registram `console.warn` com o hash de 16 caracteres. Nenhum log contém o IP em texto.
- [ ] README (proteção, tabela de status com o 403, variáveis, desbloqueio manual) e CHANGELOG atualizados. O email não aparece em nenhum arquivo do repositório.

### F05. Encerramento e bloqueio na interface de teste
- [ ] Com uma resposta de status `abuse`, a despedida aparece como mensagem do assistente, o selo e o painel mostram "Encerrada por abuso", e o campo e o botão "Enviar" ficam desabilitados depois que a requisição termina.
- [ ] No estado encerrada, o botão "Nova conversa" está habilitado. Clicar nele gera outro telefone, limpa o chat e reabilita o campo.
- [ ] Com uma resposta com `ipBlocked: true`, a despedida e o aviso de bloqueio aparecem, nessa ordem, e o campo e os botões "Enviar" e "Nova conversa" ficam desabilitados.
- [ ] Com uma resposta 403, o aviso de bloqueio aparece sem o prefixo "Erro:", e a interface fica no estado bloqueada.
- [ ] Um 429 do limite por minuto continua aparecendo como "Erro: Muitas mensagens em pouco tempo..." e não trava a interface.

### F06. Bloqueio visível ao recarregar a página
- [ ] Com o IP bloqueado, ao carregar a página o aviso de bloqueio aparece sem nenhum envio, e o campo e os botões "Enviar" e "Nova conversa" ficam desabilitados.
- [ ] Com o IP não bloqueado, a página carrega como hoje.
- [ ] 5 chamadas seguidas ao endpoint não mudam nenhum contador de uso e funcionam sem `LLM_API_KEY` e sem `PINECONE_API_KEY`.
- [ ] Sem `DEMO_MODE`, o endpoint devolve `blocked: false`.
- [ ] Com o endpoint fora do ar (erro 500, falha de rede ou mais de 5 s de espera), a página carrega no estado ativa.

### F07. Encerramento por turnos sem avanço
- [ ] Seis mensagens válidas seguidas sem avanço de etapa ("oi", "tudo bem?", "me conta uma piada", "como funciona?", "quais bancos?", "ok"): a 6ª responde 200 com a despedida fixa de F02, status `abuse`, a etapa em que estava e `finishedAt` preenchido. No 6º turno, a análise é chamada 1 vez e a geração de resposta nenhuma.
- [ ] Com o contador em 4, a análise mockada devolvendo o nome faz a etapa avançar, o contador zera, e só o 6º turno seguido sem avanço a partir dali encerra.
- [ ] Cinco turnos seguidos sem avanço não encerram: o agente responde com 2 chamadas em cada um, e o contador gravado é 5.
- [ ] A sequência "oi", "1oy2io15", "oi", "1o2i6u1", "1o5uio1u", "tudo bem?" encerra no 6º turno com a regra `no_progress`.
- [ ] Uma mensagem que F01 classifica como ruim no 6º turno sem avanço e que também completa a sequência de F02 encerra uma vez só, com a regra de F01 (`repetition` ou `no_text`) e 0 chamadas ao LLM. O contador de turnos sem avanço gravado continua 5. Com `DEMO_MODE=1`, gera 1 strike, não 2.
- [ ] Com `DEMO_MODE=1`, o encerramento por `no_progress` registra 1 strike para o hash do IP da requisição.
- [ ] Na etapa do motivo, com um motivo já gravado depois de uma falha do Pinecone e o contador em 5, a mensagem "oi" vai à consulta ao Pinecone e não é encerrada por F07. Se a consulta falha de novo, o contador continua 5 e o visitante recebe o aviso técnico.
- [ ] Com a análise mockada devolvendo JSON inválido (falha que não é do provedor) e o contador em 3, o agente responde com 2 chamadas e o contador vai a 4. Com o contador em 5, a mesma falha encerra a conversa com a regra `no_progress` e 1 chamada.
- [ ] No encerramento por `no_progress`, o contador é gravado com o valor do limite e a sequência de mensagens ruins com o valor calculado no turno. Um nome extraído pela análise nesse turno não é gravado.
- [ ] A sequência de mensagens ruins continua zerando com mensagem válida: na etapa do motivo, depois de "35" aceito como idade, as mensagens "35", "35", "Por que precisa da idade?", "35" e "35" não encerram a conversa (sequência 1, 2, 0, 0, 1; contador de turnos sem avanço 5).
- [ ] Com o contador em 5, uma mensagem que extrai o motivo vai à consulta ao Pinecone e não é encerrada por F07. Se a consulta falha, o contador continua 5.
- [ ] Uma falha do provedor na análise responde 429 ou 503 e não altera o contador gravado.
- [ ] Uma falha do banco ao gravar o encerramento responde 500, não chama a geração de resposta e não altera o contador.
- [ ] Com `ABUSE_NO_PROGRESS_TURNS=8` ou `ABUSE_NO_PROGRESS_TURNS=" 8 "`, a conversa encerra no 8º turno sem avanço. Com `abc`, `0`, `-2`, `2.5`, vazio, `1e2` ou `0x5`, o limite é 6.
- [ ] Sem `DEMO_MODE`, o encerramento acontece do mesmo jeito.
- [ ] Os 4 cenários do README não terminam em `abuse`.
- [ ] O encerramento registra um `console.warn` com o id da conversa, a etapa, `rule=no_progress` e `turns=<n>`, sem `streak` e sem o conteúdo das mensagens.
- [ ] A migration cria o contador e aplica sem erro num banco com conversas existentes (`prisma migrate deploy` local). As conversas existentes ficam com 0.
- [ ] README (proteção, funcionalidades, variáveis) e CHANGELOG atualizados.

### Cross-Feature Integration
- [ ] F01 → F02: uma mensagem que F01 classifica como `repetition` ou `no_text` soma 1 à sequência gravada por F02, e uma mensagem válida zera a sequência.
- [ ] F02 → F03: com a sequência gravada por F02 em (limite − 1), a marcação de texto sem sentido de F03 dispara o encerramento de F02 (status `abuse`, despedida fixa, `finishedAt`) sem gerar resposta.
- [ ] F02 → F04: com `DEMO_MODE=1`, cada encerramento por abuso de F02 gera exatamente 1 strike para o hash do IP da requisição, com o id da conversa no log.
- [ ] F02 → F05: a interface exibe a resposta de encerramento de F02 (status `abuse`, etapa, despedida) no estado encerrada.
- [ ] F04 → F05: `ipBlocked` e `blockMessage` na resposta do 3º strike, e o 403 seguinte, levam a interface ao estado bloqueada com o texto de F04.
- [ ] F04 → F06: o endpoint de consulta devolve o bloqueio gravado por F04, com a mesma mensagem, e deixa de devolvê-lo quando o bloqueio expira.
- [ ] F05 → F06: ao carregar a página com o IP bloqueado, a interface aplica o mesmo estado visual de bloqueio de F05.
- [ ] F02 → F07: o encerramento de F07 usa o encerramento por abuso de F02 (status `abuse`, despedida fixa, `finishedAt`) e emite o mesmo evento de encerramento; depois dele, um POST para a conversa responde 409.
- [ ] F07 → F03: com o contador gravado por F07 em (limite − 1) e a sequência de F02 em (limite − 1), a marcação de texto sem sentido de F03 encerra pelo ponto de encerramento de F07 uma vez só, com a regra `gibberish` e sem gerar resposta.
- [ ] F07 → F04 (pelo evento de F02), com `DEMO_MODE=1`: três conversas do mesmo IP encerradas por `no_progress`, com 6 turnos cada (18 mensagens), geram 3 strikes. A 3ª responde com `ipBlocked: true`, e o POST seguinte recebe 403.
- [ ] Ponta a ponta, com `DEMO_MODE=1`: três conversas abusivas do mesmo IP, com recarga entre elas, terminam com a página bloqueada, e uma nova recarga mostra o bloqueio sem nenhum envio.
