import { FunnelStep } from "@prisma/client";

// Regra de encerramento que o grafo pode decidir. A F03 acrescenta "gibberish".
export type GraphClosureRule = "no_progress";

export interface ConversationState {
  phoneNumber: string;
  messages: Array<{ role: string; content: string }>;
  name: string | null;
  age: number | null;
  purchaseReason: string | null;
  qualified: boolean | null;
  funnelStep: FunnelStep;
  response?: string;
  // Entradas do turno (F07): quem lê o banco e o ambiente é o serviço; o grafo
  // só recebe a etapa do início do turno, o contador e o limite.
  turnStartStep?: FunnelStep;
  noProgressTurns?: number;
  noProgressLimit?: number;
  // Saídas do turno (F07): a decisão de encerrar e a falha técnica do Pinecone.
  closureRule?: GraphClosureRule | null;
  pineconeFailed?: boolean;
}
