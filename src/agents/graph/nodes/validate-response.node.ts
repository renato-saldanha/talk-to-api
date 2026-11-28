import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";

export function validateResponseNode(
  state: ConversationState,
): Partial<ConversationState> {
  const currentStep = state.funnelStep;

  if (currentStep === FunnelStep.collect_name) {
    if (state.name && state.name.trim().length > 0) {
      return { funnelStep: FunnelStep.collect_age };
    }
  }

  if (currentStep === FunnelStep.collect_age) {
    if (state.age !== null && state.age !== undefined) {
      return { funnelStep: FunnelStep.collect_purchase_reason };
    }
  }

  if (currentStep === FunnelStep.collect_purchase_reason) {
    if (state.purchaseReason && state.purchaseReason.trim().length > 0) {
      return {};
    }
  }

  return {};
}
