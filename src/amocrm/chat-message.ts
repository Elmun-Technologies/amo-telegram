import type { MessageContent } from '../telegram/message.js';

export interface ChatParticipant {
  id: string;
  name: string;
  ref_id?: string;
  profile_link?: string;
}

export interface ChatEvent {
  event_type: 'new_message' | 'edit_message';
  payload: {
    timestamp: number;
    msec_timestamp: number;
    msgid: string;
    conversation_id: string;
    message: { type: 'text'; text: string };
    silent?: boolean;
    sender?: ChatParticipant;
    receiver?: ChatParticipant;
  };
}

export interface TelegramChat {
  id: number;
  first_name?: string | undefined;
  last_name?: string | undefined;
  username?: string | undefined;
}

export interface OutgoingChatMessage {
  account: { id: number; label: string; managerAmojoId: string | null };
  chat: TelegramChat;
  messageId: number;
  sentAt: Date;
  content: MessageContent;
  author: 'client' | 'manager' | 'bot';
  /** Kanal botining ID'si: menejer aniqlanmaganda xabar uning nomidan boradi. */
  botId: string;
  silent: boolean;
}

/** Fayllarning o'zi 5-bosqichda yuboriladi, hozircha turi va izohi boradi. */
const FILE_LABELS: Record<string, string> = {
  photo: 'rasm',
  video: 'video',
  animation: 'GIF',
  document: 'fayl',
  audio: 'audio',
  voice: 'ovozli xabar',
  video_note: 'video xabar',
};

export function chatText({ type, text, file }: MessageContent): string {
  if (!file) return text;
  const label = [FILE_LABELS[type] ?? type, file.file_name].filter(Boolean).join(': ');
  return [`[${label}]`, text].filter(Boolean).join(' ');
}

export function newMessage(input: OutgoingChatMessage): ChatEvent {
  const client = clientOf(input.chat);
  const event = baseEvent('new_message', input);
  event.payload.silent = input.silent;
  event.payload.sender = input.author === 'client' ? client : staffOf(input);
  // Kiruvchi xabarda receiver yuborilmaydi: amoCRM yo'nalishni shundan ajratadi.
  if (input.author !== 'client') event.payload.receiver = client;
  return event;
}

export function editMessage(
  input: Pick<OutgoingChatMessage, 'account' | 'chat' | 'messageId' | 'sentAt' | 'content'>,
): ChatEvent {
  return baseEvent('edit_message', input);
}

/** Suhbatning amoCRM'ga beriladigan ID'si (CLAUDE.md, "Identifikatorlar"). */
export const conversationIdOf = (accountId: number, chatId: number): string =>
  `tg-${accountId}-${chatId}`;

export function parseConversationId(
  id: string | undefined,
): { accountId: number; chatId: number } | undefined {
  const match = /^tg-(\d{1,15})-(\d{1,15})$/.exec(id ?? '');
  return match ? { accountId: Number(match[1]), chatId: Number(match[2]) } : undefined;
}

function baseEvent(
  type: ChatEvent['event_type'],
  input: Pick<OutgoingChatMessage, 'account' | 'chat' | 'messageId' | 'sentAt' | 'content'>,
): ChatEvent {
  const seconds = Math.floor(input.sentAt.getTime() / 1000);
  const conversationId = conversationIdOf(input.account.id, input.chat.id);
  return {
    event_type: type,
    payload: {
      timestamp: seconds,
      // Telegram vaqti soniyagacha aniq. Bir soniyadagi xabarlar tartibini message_id saqlaydi.
      msec_timestamp: seconds * 1000 + (input.messageId % 1000),
      msgid: `${conversationId}-${input.messageId}`,
      conversation_id: conversationId,
      message: { type: 'text', text: chatText(input.content) },
    },
  };
}

/** Shaxsiy chatda chat ID = mijozning user ID'si, ism ham doim mijozniki. */
export function clientOf(chat: TelegramChat): ChatParticipant {
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ').trim();
  return {
    id: `tg-u-${chat.id}`,
    name: name || chat.username || `Telegram ${chat.id}`,
    ...(chat.username ? { profile_link: `https://t.me/${chat.username}` } : {}),
  };
}

function staffOf({ account, author, botId }: OutgoingChatMessage): ChatParticipant {
  return author === 'manager' && account.managerAmojoId
    ? { id: `tg-m-${account.id}`, name: account.label, ref_id: account.managerAmojoId }
    : { id: `tg-b-${account.id}`, name: account.label, ref_id: botId };
}
