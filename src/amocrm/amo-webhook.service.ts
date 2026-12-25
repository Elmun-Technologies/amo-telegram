import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { AMO_EVENTS, QueueService } from '../queue/queue.service.js';
import { type AmoReply, hookSchema, isOwnMessage } from './amo-webhook.schema.js';

@Injectable()
export class AmoWebhookService {
  private readonly logger = new Logger(AmoWebhookService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  async receive(scopeId: string, body: unknown): Promise<void> {
    const parsed = hookSchema.safeParse(body);
    if (!parsed.success) {
      const paths = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
      this.logger.error(`amoCRM hook formati noto'g'ri, tashlandi: ${paths}`);
      return;
    }
    const reply = parsed.data.message;
    if (!reply) return;

    const tenant = await this.db
      .selectFrom('tenants')
      .select('id')
      .where('amo_scope_id', '=', scopeId)
      .executeTakeFirst();
    if (!tenant) {
      this.logger.error('amoCRM hook ulanmagan akkauntdan keldi, tashlandi');
      return;
    }
    await this.store(tenant.id, reply);
  }

  /** @returns yangi xabar edimi. Takroriy va o'zimiz yuborgan xabar tashlanadi */
  async store(tenantId: number, reply: AmoReply): Promise<boolean> {
    if (isOwnMessage(reply.message.client_id)) return false;
    return this.db.transaction().execute(async (trx) => {
      const event = await trx
        .insertInto('inbound_events')
        .values({
          tenant_id: tenantId,
          source: 'amocrm',
          external_id: reply.message.id,
          payload_enc: this.encryption.encryptJson(reply),
          processed_at: null,
        })
        .onConflict((oc) => oc.columns(['source', 'external_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!event) return false;
      await this.queue.enqueue(trx, AMO_EVENTS, `${tenantId}:${reply.conversation.id}`, {
        tenantId,
        eventId: event.id,
      });
      return true;
    });
  }
}
