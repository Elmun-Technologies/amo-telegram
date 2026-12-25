import type { ColumnType, Generated, Insertable, JSONColumnType, Selectable } from 'kysely';

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type CreatedAt = ColumnType<Date, Date | string | undefined, never>;
type UpdatedAt = ColumnType<Date, Date | string | undefined, Date | string>;

/** Hamma `*_enc` ustunlar AES-256-GCM bilan shifrlangan (CLAUDE.md, 11-qaror). */
export interface Database {
  tenants: TenantsTable;
  telegram_accounts: TelegramAccountsTable;
  business_connections: BusinessConnectionsTable;
  conversations: ConversationsTable;
  messages: MessagesTable;
  inbound_events: InboundEventsTable;
  dead_letters: DeadLettersTable;
}

export interface TenantsTable {
  id: Generated<number>;
  name: string;
  amo_subdomain: string;
  amojo_id: string | null;
  amo_scope_id: string | null;
  history_from: ColumnType<Date | null, Date | string | undefined, Date | string>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface TelegramAccountsTable {
  id: Generated<number>;
  tenant_id: number;
  telegram_user_id: number;
  label: string;
  is_allowed: Generated<boolean>;
  amo_user_id: number | null;
  amojo_user_id: string | null;
  amo_source_id: number | null;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface BusinessConnectionsTable {
  id: Generated<number>;
  tenant_id: number;
  telegram_account_id: number;
  connection_id: string;
  user_chat_id: number;
  is_enabled: boolean;
  can_reply: boolean;
  connected_at: Timestamp;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface ConversationsTable {
  id: Generated<number>;
  tenant_id: number;
  telegram_account_id: number;
  chat_id: number;
  amo_chat_id: string | null;
  last_incoming_at: Timestamp | null;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type MessageOrigin = 'client' | 'phone' | 'amocrm';
export type MessageStatus = 'pending' | 'delivered' | 'failed' | 'unknown';

export interface MessagesTable {
  id: Generated<number>;
  tenant_id: number;
  conversation_id: number;
  origin: MessageOrigin;
  type: string;
  status: Generated<MessageStatus>;
  telegram_message_id: number | null;
  amo_message_id: string | null;
  content_enc: Buffer | null;
  error_code: string | null;
  sent_at: Timestamp;
  edited_at: Timestamp | null;
  deleted_at: Timestamp | null;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface InboundEventsTable {
  id: Generated<number>;
  tenant_id: number;
  source: 'telegram' | 'amocrm';
  external_id: string;
  payload_enc: Buffer | null;
  received_at: CreatedAt;
  processed_at: Timestamp | null;
}

export interface DeadLettersTable {
  id: Generated<number>;
  tenant_id: number;
  queue: string;
  inbound_event_id: number | null;
  message_id: number | null;
  reason: string;
  attempts: number;
  job: JSONColumnType<object> | null;
  job_key: string | null;
  created_at: CreatedAt;
  requeued_at: Timestamp | null;
}

export type Tenant = Selectable<TenantsTable>;
export type NewTenant = Insertable<TenantsTable>;
