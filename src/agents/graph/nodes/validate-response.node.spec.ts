import { validateResponseNode } from "./validate-response.node";
import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";

describe("validateResponseNode", () => {
  it("should advance to collect_age when name is provided", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const result = validateResponseNode(state);

    expect(result.funnelStep).toBe(FunnelStep.collect_age);
  });

  it("should advance to collect_purchase_reason when age is provided", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    const result = validateResponseNode(state);

    expect(result.funnelStep).toBe(FunnelStep.collect_purchase_reason);
  });

  it("should not advance when name is missing", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const result = validateResponseNode(state);

    expect(result.funnelStep).toBeUndefined();
  });

  it("should not advance when age is missing", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    const result = validateResponseNode(state);

    expect(result.funnelStep).toBeUndefined();
  });

  it("should not advance when name is empty string", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "   ",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const result = validateResponseNode(state);

    expect(result.funnelStep).toBeUndefined();
  });

  it("should not advance when purchaseReason is empty string", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "   ",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const result = validateResponseNode(state);

    expect(result).toEqual({});
  });

  it("should return empty object for other funnel steps", () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Sair do aluguel",
      qualified: true,
      funnelStep: FunnelStep.qualified,
    };

    const result = validateResponseNode(state);

    expect(result).toEqual({});
  });
});
