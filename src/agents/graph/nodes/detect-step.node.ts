import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";

export function detectStepNode(
  state: ConversationState,
): Partial<ConversationState> {
  if (state.qualified === true) {
    return { funnelStep: FunnelStep.qualified };
  }

  if (state.qualified === false) {
    return { funnelStep: FunnelStep.rejected };
  }

  if (!state.name) {
    return { funnelStep: FunnelStep.collect_name };
  }

  if (state.age === null || state.age === undefined) {
    return { funnelStep: FunnelStep.collect_age };
  }

  if (!state.purchaseReason) {
    return { funnelStep: FunnelStep.collect_purchase_reason };
  }

  return { funnelStep: state.funnelStep };
}
