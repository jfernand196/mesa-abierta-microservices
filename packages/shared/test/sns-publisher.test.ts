import { randomUUID } from "node:crypto";
import type { PublishBatchCommand, PublishBatchCommandOutput } from "@aws-sdk/client-sns";
import { describe, expect, it, vi } from "vitest";
import { createSnsPublisher, type SnsSender } from "../src/aws/sns-publisher";
import type { DomainEvent } from "../src/events";

const topicArn = "arn:aws:sns:us-east-1:123456789012:events";

function delivered(): DomainEvent {
  const orderId = randomUUID();
  return {
    eventId: randomUUID(),
    type: "order.delivered",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: { orderId },
  };
}

function fakeSns(failed: PublishBatchCommandOutput["Failed"] = []) {
  const send = vi.fn<(command: PublishBatchCommand) => Promise<PublishBatchCommandOutput>>(() =>
    Promise.resolve({ Successful: [], Failed: failed } as unknown as PublishBatchCommandOutput),
  );
  return { send, sns: { send } as unknown as SnsSender };
}

describe("createSnsPublisher", () => {
  it("publica en lotes de 10 con el type como atributo", async () => {
    const { send, sns } = fakeSns();
    const events = Array.from({ length: 23 }, delivered);

    await createSnsPublisher(topicArn, sns)(events);

    const inputs = send.mock.calls.map(([command]) => command.input);
    expect(inputs.map((input) => input.PublishBatchRequestEntries?.length)).toEqual([10, 10, 3]);
    expect(inputs[0]?.TopicArn).toBe(topicArn);
    expect(inputs[0]?.PublishBatchRequestEntries?.[0]).toEqual({
      Id: events[0]?.eventId,
      Message: JSON.stringify(events[0]),
      MessageAttributes: { type: { DataType: "String", StringValue: "order.delivered" } },
    });
  });

  it("lanza si SNS rechaza alguna entrada aunque la llamada responda bien", async () => {
    const { sns } = fakeSns([{ Id: "e1", Code: "InternalError", SenderFault: false }]);
    await expect(createSnsPublisher(topicArn, sns)([delivered()])).rejects.toThrow(
      "SNS rechazó 1 de 1 eventos (e1: InternalError)",
    );
  });

  it("sin eventos no llama a SNS", async () => {
    const { send, sns } = fakeSns();
    await createSnsPublisher(topicArn, sns)([]);
    expect(send).not.toHaveBeenCalled();
  });
});
