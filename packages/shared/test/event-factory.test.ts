import { describe, expect, it } from "vitest";
import { createEvent } from "../src/event-factory";
import { parseEvent } from "../src/event-validation";

describe("createEvent", () => {
  it("arma el sobre de §4.4 con el orderId como correlationId y pasa la validación", () => {
    const orderId = "00000000-0000-4000-8000-000000000001";
    const event = createEvent(
      "order.preparing",
      { orderId },
      {
        newId: () => "00000000-0000-4000-8000-0000000000aa",
        now: new Date("2026-11-14T12:00:00Z"),
      },
    );

    expect(event).toEqual({
      eventId: "00000000-0000-4000-8000-0000000000aa",
      type: "order.preparing",
      version: 1,
      occurredAt: "2026-11-14T12:00:00.000Z",
      correlationId: orderId,
      payload: { orderId },
    });
    expect(parseEvent(JSON.stringify(event))).toEqual(event);
  });
});
