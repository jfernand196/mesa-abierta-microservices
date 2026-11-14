import { CfnOutput, Stack, type StackProps } from "aws-cdk-lib";
import { Topic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";

/**
 * Topic único de eventos (PLANNING §3.1, fan-out SNS + SQS). Cada servicio crea su cola y su
 * suscripción en su propio stack, así este stack no conoce a los servicios.
 */
export class EventBusStack extends Stack {
  readonly topic: Topic;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.topic = new Topic(this, "Events", { displayName: "alegra-free-lunch events" });

    new CfnOutput(this, "EventsTopicArn", { value: this.topic.topicArn });
  }
}
