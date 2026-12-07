import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";
import { createChatModel } from "../../../core/llm-config";
import { isProviderError, logFailure } from "../../../core/provider-errors";

const PERSONA =
  "Você é a assistente virtual de uma correspondente de financiamento imobiliário, atendendo pelo WhatsApp. " +
  "Seu papel é fazer uma pré-triagem rápida (nome, idade e motivo para comprar o imóvel) " +
  "para oferecer uma simulação gratuita com um especialista a quem tem um motivo forte para comprar.";

const LANG_RULE = "Responda SEMPRE em português do Brasil.";

// Regras dos passos de coleta: sem elas o modelo só reformula o pedido do passo
// e ignora o que o usuário escreveu (perguntas, respostas parciais, reclamações).
const CONVERSATION_RULES = `Regras:
- Leia a última mensagem do usuário e reaja a ela antes de pedir o dado.
- Se o usuário fez uma pergunta (ex.: "o que você faz?"), responda em uma frase curta e só depois peça o dado.
- Se ele respondeu algo incompleto ou vago (ex.: "trinta e poucos" em vez da idade), agradeça e explique o que ainda falta.
- Não repita cumprimentos nem frases que você já disse no histórico (ex.: não diga "Prazer" de novo).
- Seja natural e breve: no máximo 2-3 frases. ${LANG_RULE}`;

function formatHistory(state: ConversationState): string {
  if (state.messages.length === 0) return "(sem mensagens)";
  return state.messages.map((m) => `${m.role}: ${m.content}`).join("\n");
}

// A idade vem do nó de extração, que recebe a data de hoje. Sem esta regra, um
// modelo com outra noção da data atual recalculava a idade a partir da data de
// nascimento no histórico e citava um valor diferente do salvo (visto com o Gemini).
export function ageRule(state: ConversationState): string {
  if (state.age === null || state.age === undefined) return "";
  const today = new Date().toISOString().slice(0, 10);
  return `A idade do lead (${state.age} anos) já foi calculada pelo sistema; hoje é ${today}. Se mencionar a idade, use exatamente ${state.age} anos e não recalcule a partir de datas do histórico.`;
}

function collectPrompt(state: ConversationState, task: string): string {
  const rule = ageRule(state);
  return `${PERSONA}

Histórico da conversa (a última linha é a mensagem que você vai responder):
${formatHistory(state)}

Sua tarefa agora: ${task}

${CONVERSATION_RULES}${rule ? `\n- ${rule}` : ""}`;
}

export async function generateResponseNode(
  state: ConversationState,
): Promise<Partial<ConversationState>> {
  const llm = createChatModel(0.8);

  const conversationHistory = formatHistory(state);

  let prompt = "";

  if (state.funnelStep === FunnelStep.qualified) {
    prompt = `${PERSONA} O lead foi qualificado com base no motivo forte para comprar o imóvel.

Histórico da conversa:
${conversationHistory}

Dados do lead:
- Nome: ${state.name}
- Idade: ${state.age} anos
- Motivo para comprar o imóvel: ${state.purchaseReason}

${ageRule(state)}

Gere uma resposta acolhedora, reconhecendo o objetivo do lead e oferecendo agendar uma simulação gratuita de financiamento com um especialista. Seja profissional e amigável. Máximo 2-3 frases. ${LANG_RULE}`;
  } else if (state.funnelStep === FunnelStep.rejected) {
    prompt = `${PERSONA} O lead não atende aos critérios de qualificação.

Histórico da conversa:
${conversationHistory}

Dados do lead:
- Nome: ${state.name}
- Idade: ${state.age} anos
- Motivo para comprar o imóvel: ${state.purchaseReason}

${ageRule(state)}

Gere uma resposta educada e respeitosa explicando que, por enquanto, não vamos agendar a simulação com especialista, e ofereça enviar conteúdos sobre financiamento para quando o plano de compra estiver mais definido. Seja gentil e profissional. Máximo 2-3 frases. ${LANG_RULE}`;
  } else if (state.funnelStep === FunnelStep.collect_name) {
    prompt = collectPrompt(
      state,
      "dar as boas-vindas ao novo lead e descobrir o nome dele.",
    );
  } else if (state.funnelStep === FunnelStep.collect_age) {
    prompt = collectPrompt(
      state,
      `O nome do lead é ${state.name}. Descobrir a idade do lead, em anos. Se perguntarem o porquê: a idade define o prazo máximo do financiamento.`,
    );
  } else if (state.funnelStep === FunnelStep.collect_purchase_reason) {
    prompt = collectPrompt(
      state,
      `O lead se chama ${state.name} e tem ${state.age} anos. Descobrir o principal motivo para querer comprar um imóvel agora, com interesse genuíno.`,
    );
  } else {
    prompt = collectPrompt(
      state,
      "Continue a conversa de forma natural e profissional.",
    );
  }

  try {
    const response = await llm.invoke(prompt);
    const content =
      typeof response === "string"
        ? response
        : (response as any).content?.toString() || String(response);
    return { response: content.trim() };
  } catch (error) {
    if (isProviderError(error)) {
      throw error;
    }
    logFailure("Falha na geração da resposta", error);
    return {
      response: "Desculpe, ocorreu um erro. Por favor, tente novamente.",
    };
  }
}
