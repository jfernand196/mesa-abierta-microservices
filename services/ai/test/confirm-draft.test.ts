import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/infra/runtime", () => ({ readAiRuntime: () => ({ drafts: {}, services: {} }) }));
const { createConfirmDraftHandler } = await import("../src/handlers/confirm-draft");

beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const DRAFT_ID = "00000000-0000-4000-8000-0000000000aa";
const event = {
  requestContext: { requestId: "req-1" },
  pathParameters: { id: DRAFT_ID },
} as unknown as APIGatewayProxyEventV2;

const draft = {
  id: DRAFT_ID,
  dishes: 2,
  status: "CONFIRMED" as const,
  conversationId: "c",
  createdAt: "",
  expiresAt: 0,
};

function deps(overrides = {}) {
  return {
    confirm: vi.fn().mockResolvedValue({ kind: "confirmed", draft }),
    revert: vi.fn().mockResolvedValue(undefined),
    attachBatch: vi.fn().mockResolvedValue(undefined),
    createOrders: vi.fn().mockResolvedValue({ batchId: "b-1", quantity: 2, orderIds: [] }),
    now: () => new Date("2026-11-15T20:00:00Z"),
    ...overrides,
  };
}

describe("POST /ai/drafts/{id}/confirm", () => {
  it("confirma el borrador y crea el pedido real con sus platos", async () => {
    const d = deps();

    const res = await createConfirmDraftHandler(d)(event);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body ?? "")).toEqual({ draftId: DRAFT_ID, batchId: "b-1", quantity: 2 });
    expect(d.createOrders).toHaveBeenCalledWith(2);
    expect(d.attachBatch).toHaveBeenCalledWith(DRAFT_ID, "b-1");
  });

  it("un segundo clic responde 409 y no crea otro pedido", async () => {
    const d = deps({ confirm: vi.fn().mockResolvedValue({ kind: "already_confirmed" }) });

    const res = await createConfirmDraftHandler(d)(event);

    expect(res.statusCode).toBe(409);
    expect(d.createOrders).not.toHaveBeenCalled();
  });

  it("si POST /orders falla, devuelve el borrador a PENDING para reintentar", async () => {
    const d = deps({ createOrders: vi.fn().mockRejectedValue(new Error("503")) });

    const res = await createConfirmDraftHandler(d)(event);

    expect(res.statusCode).toBe(500);
    expect(d.revert).toHaveBeenCalledWith(DRAFT_ID);
  });
});
