import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import mqtt from 'mqtt';
import { randomBytes } from 'node:crypto';

export interface TraceEvent {
  type: string;
  workspaceId: string;
  projectKey: string;
  /** Human id such as WEB-12 or WEB-RUN-3. */
  ref: string;
  entityId: string;
  actor: string;
  at: string;
  data: Record<string, unknown>;
}

/** Topic every change in a project is published on. Clients subscribe per project. */
export const projectTopic = (workspaceId: string, projectKey: string) =>
  `trace/${workspaceId}/${projectKey}/events`;

/**
 * Publishes change events to the MQTT broker. The Go notifier turns them into
 * per-user notifications; the web app subscribes for live updates.
 */
@Injectable()
export class EventsService implements OnModuleDestroy {
  private readonly log = new Logger(EventsService.name);
  private readonly client = process.env.MQTT_URL
    ? mqtt.connect(process.env.MQTT_URL, {
        // A client that uses the same id takes over the connection, so nobody may guess it.
        clientId: `trace-api-${process.pid}-${randomBytes(8).toString('hex')}`,
        reconnectPeriod: 2000,
        // The broker lets only service accounts publish.
        username: process.env.MQTT_USERNAME,
        password: process.env.MQTT_PASSWORD,
      })
    : null;

  constructor() {
    this.client?.on('error', (err) => this.log.warn(`mqtt: ${err.message}`));
    if (!this.client) this.log.warn('MQTT_URL not set; events are not published');
  }

  publish(event: Omit<TraceEvent, 'at'>): void {
    if (!this.client) return;
    const full: TraceEvent = { ...event, at: new Date().toISOString() };
    this.client.publish(projectTopic(event.workspaceId, event.projectKey), JSON.stringify(full), {
      qos: 1,
    });
  }

  async onModuleDestroy() {
    await this.client?.endAsync();
  }
}
