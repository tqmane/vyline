import { describe, expect, it } from "bun:test";
import {
  isDestroyOperationType,
  isReactionOperationType,
  isReadOperationType,
  isReceiveMessageOperationType,
  groupMembershipKind,
} from "./talkOperationTypes";

describe("Talk operation type classification", () => {
  it("keeps SEND_MESSAGE (25) out of receive and read paths", () => {
    expect(isReceiveMessageOperationType("25")).toBe(false);
    expect(isReadOperationType("25")).toBe(false);
  });

  it("recognizes the protocol receive-message code", () => {
    expect(isReceiveMessageOperationType("26")).toBe(true);
  });

  it("recognizes read notifications, SEND_CHAT_CHECKED (40), and watermarks", () => {
    expect(isReadOperationType("55")).toBe(true);
    expect(isReadOperationType("40")).toBe(true);
    expect(isReadOperationType("SEND_CHAT_CHECKED")).toBe(true);
    expect(isReadOperationType("28")).toBe(true);
    expect(isReadOperationType("91")).toBe(true);
  });

  it("recognizes real reaction opcodes (139, 140, 154) and rejects legacy misclassified codes", () => {
    expect(isReactionOperationType("139")).toBe(true);
    expect(isReactionOperationType("SEND_REACTION")).toBe(true);
    expect(isReactionOperationType("140")).toBe(true);
    expect(isReactionOperationType("NOTIFIED_SEND_REACTION")).toBe(true);
    expect(isReactionOperationType("154")).toBe(true);
    expect(isReactionOperationType("NOTIFIED_GCS_REACTION")).toBe(true);
    expect(isReactionOperationType("55")).toBe(false);
    expect(isReactionOperationType("58")).toBe(false);
    expect(isReactionOperationType("65")).toBe(false);
  });

  it("recognizes real destroy opcodes (64, 65) and rejects legacy misclassified codes", () => {
    expect(isDestroyOperationType("64")).toBe(true);
    expect(isDestroyOperationType("DESTROY_MESSAGE")).toBe(true);
    expect(isDestroyOperationType("65")).toBe(true);
    expect(isDestroyOperationType("NOTIFIED_DESTROY_MESSAGE")).toBe(true);
    expect(isDestroyOperationType("7")).toBe(false);
    expect(isDestroyOperationType("8")).toBe(false);
  });
});

it("classifies real chat membership opcodes without treating unrelated events as invitations", () => {
  for (const code of ["123", "124", "12", "13", "NOTIFIED_INVITE_INTO_CHAT"]) expect(groupMembershipKind(code)).toBe("invited");
  for (const code of ["129", "130", "16", "17"]) expect(groupMembershipKind(code)).toBe("joined");
  expect(groupMembershipKind("128")).toBe("left");
  expect(groupMembershipKind("133")).toBe("kicked");
  for (const code of ["33", "34", "35", "122", "126"]) expect(groupMembershipKind(code)).toBeUndefined();
});
