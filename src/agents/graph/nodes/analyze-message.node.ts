import { ConversationState } from "../../state/conversation-state";
import { createChatModel } from "../../../core/llm-config";
import { isProviderError } from "../../../core/provider-errors";

// O modelo pode devolver a idade como número ou texto ("35"); qualquer coisa
// fora de uma idade plausível é tratada como não informada.
export function parseAge(value: unknown): number | null {
  const age = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof age !== "number" || !Number.isInteger(age)) return null;
  return age > 0 && age < 120 ? age : null;
}

export async function analyzeMessageNode(
  state: ConversationState,
): Promise<Partial<ConversationState>> {
  const llm = createChatModel(0.7);

  const today = new Date().toISOString().slice(0, 10);
  const lastMessage = state.messages[state.messages.length - 1];
  const prompt = `Analise a mensagem do usuário e extraia as informações relevantes.
O usuário está em um fluxo de financiamento imobiliário para coletar: nome, idade e motivo para comprar um imóvel.
A mensagem pode estar em português (ex.: "Meu nome é Maria", "Tenho 35 anos", "Quero sair do aluguel").

Mensagem do usuário: "${lastMessage.content}"

Contexto da conversa:
${state.messages
  .slice(0, -1)
  .map((m) => `${m.role}: ${m.content}`)
  .join("\n")}

Estado atual:
- Nome: ${state.name || "não coletado"}
- Idade: ${state.age ?? "não coletada"}
- Motivo para comprar o imóvel: ${state.purchaseReason || "não coletado"}
- Etapa do funil: ${state.funnelStep}

Retorne APENAS um objeto JSON com as chaves exatas:
- name: nome extraído (se houver na mensagem, senão null)
- age: idade em anos, como número inteiro (ex.: 35). Se o usuário informar a data de nascimento, calcule a idade considerando que hoje é ${today}. Se não houver, null
- purchaseReason: motivo para comprar o imóvel extraído (se houver, senão null)

Retorne SOMENTE JSON válido, sem outro texto.`;

  try {
    const response = await llm.invoke(prompt);
    const content =
      typeof response === "string"
        ? response
        : (response as any).content?.toString() || String(response);
    const jsonMatch = content.match(/\{[\s\S]*\}/);

    if (jsonMatch) {
      const extracted = JSON.parse(jsonMatch[0]);
      return {
        name: extracted.name || state.name,
        age: parseAge(extracted.age) ?? state.age,
        purchaseReason: extracted.purchaseReason || state.purchaseReason,
      };
    }
  } catch (error) {
    if (isProviderError(error)) {
      throw error;
    }
    console.error("Error analyzing message:", error);
  }

  return {};
}
