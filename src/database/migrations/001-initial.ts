import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE tenants (
      id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name          text NOT NULL,
      amo_subdomain text NOT NULL UNIQUE,
      amojo_id      uuid UNIQUE,
      amo_scope_id  text UNIQUE,
      created_at    timestamptz NOT NULL DEFAULT now(),
      updated_at    timestamptz NOT NULL DEFAULT now()
    )`.execute(db);

  await sql`
    CREATE TABLE telegram_accounts (
      id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id        bigint NOT NULL REFERENCES tenants (id),
      telegram_user_id bigint NOT NULL UNIQUE,
      label            text NOT NULL,
      is_allowed       boolean NOT NULL DEFAULT true,
      amo_user_id      bigint,
      amojo_user_id    uuid,
      amo_source_id    bigint,
      created_at       timestamptz NOT NULL DEFAULT now(),
      updated_at       timestamptz NOT NULL DEFAULT now()
    )`.execute(db);
  await sql`CREATE INDEX ON telegram_accounts (tenant_id)`.execute(db);

  await sql`
    CREATE TABLE business_connections (
      id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id           bigint NOT NULL REFERENCES tenants (id),
      telegram_account_id bigint NOT NULL REFERENCES telegram_accounts (id),
      connection_id       text NOT NULL UNIQUE,
      user_chat_id        bigint NOT NULL,
      is_enabled          boolean NOT NULL,
      can_reply           boolean NOT NULL,
      connected_at        timestamptz NOT NULL,
      created_at          timestamptz NOT NULL DEFAULT now(),
      updated_at          timestamptz NOT NULL DEFAULT now()
    )`.execute(db);
  // Bitta lichkada bir vaqtda faqat bitta faol ulanish bo'ladi.
  await sql`
    CREATE UNIQUE INDEX business_connections_one_enabled
      ON business_connections (telegram_account_id) WHERE is_enabled`.execute(db);

  await sql`
    CREATE TABLE conversations (
      id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id           bigint NOT NULL REFERENCES tenants (id),
      telegram_account_id bigint NOT NULL REFERENCES telegram_accounts (id),
      chat_id             bigint NOT NULL,
      amo_chat_id         uuid,
      last_incoming_at    timestamptz,
      created_at          timestamptz NOT NULL DEFAULT now(),
      updated_at          timestamptz NOT NULL DEFAULT now(),
      UNIQUE (telegram_account_id, chat_id)
    )`.execute(db);
  await sql`CREATE UNIQUE INDEX ON conversations (tenant_id, amo_chat_id)`.execute(db);

  await sql`
    CREATE TABLE messages (
      id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id           bigint NOT NULL REFERENCES tenants (id),
      conversation_id     bigint NOT NULL REFERENCES conversations (id),
      origin              text NOT NULL CHECK (origin IN ('client', 'phone', 'amocrm')),
      type                text NOT NULL,
      status              text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'delivered', 'failed', 'unknown')),
      telegram_message_id bigint,
      amo_message_id      uuid,
      content_enc         bytea,
      error_code          text,
      sent_at             timestamptz NOT NULL,
      edited_at           timestamptz,
      deleted_at          timestamptz,
      created_at          timestamptz NOT NULL DEFAULT now(),
      updated_at          timestamptz NOT NULL DEFAULT now(),
      UNIQUE (conversation_id, telegram_message_id),
      UNIQUE (tenant_id, amo_message_id),
      CHECK (telegram_message_id IS NOT NULL OR amo_message_id IS NOT NULL)
    )`.execute(db);

  await sql`
    CREATE TABLE inbound_events (
      id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id    bigint NOT NULL REFERENCES tenants (id),
      source       text NOT NULL CHECK (source IN ('telegram', 'amocrm')),
      external_id  text NOT NULL,
      payload_enc  bytea,
      received_at  timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz,
      UNIQUE (source, external_id)
    )`.execute(db);
  await sql`CREATE INDEX ON inbound_events (received_at)`.execute(db);

  await sql`
    CREATE TABLE dead_letters (
      id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id        bigint NOT NULL REFERENCES tenants (id),
      queue            text NOT NULL,
      inbound_event_id bigint REFERENCES inbound_events (id),
      message_id       bigint REFERENCES messages (id),
      reason           text NOT NULL,
      attempts         integer NOT NULL,
      created_at       timestamptz NOT NULL DEFAULT now(),
      requeued_at      timestamptz
    )`.execute(db);
  await sql`CREATE INDEX ON dead_letters (created_at) WHERE requeued_at IS NULL`.execute(db);
}
