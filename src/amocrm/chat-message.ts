import { type AmoFileType, fileInfo, isTransferable } from '../media/file-info.js';
import type { MessageContent } from '../telegram/message.js';

export interface ChatParticipant {
  id: string;
  name: string;
  ref_id?: string;
  profile_link?: string;
}

export type ChatMessageBody =
  | { type: 'text'; text: string }
  | {
      type: AmoFileType;
      text: string;
      media: string;
      file_name: string;
      file_size: number;
      media_duration?: number;
    };

export interface ChatEvent {
  event_type: 'new_message' | 'edit_message';
  payload: {
    timestamp: number;
    msec_timestamp: number;
    msgid: string;
    conversation_id: string;
    message: ChatMessageBody;
    silent?: boolean;
    source?: { external_id: string };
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
  account: { id: number; label: string; managerAmojoId: string | null; hasSource: boolean };
  chat: TelegramChat;
  messageId: number;
  sentAt: Date;
  content: MessageContent;
  /** Faylga imzoli havola. Fayl bo'lmasa, ishlatilmaydi. */
  mediaUrl: string;
  author: 'client' | 'manager' | 'bot';
  /** Kanal botining ID'si: menejer aniqlanmaganda xabar uning nomidan boradi. */
  botId: string;
  silent: boolean;
}

type MessageCore = Pick<
  OutgoingChatMessage,
  'account' | 'chat' | 'messageId' | 'sentAt' | 'content' | 'mediaUrl'
>;

/** Uzatib bo'lmaydigan fayl jim yo'qolmaydi: o'rniga "[video: nomi, Telegram'da ko'ring]" boradi. */
export function messageBody(
  { type, text, file }: MessageContent,
  messageId: number,
  mediaUrl: string,
): ChatMessageBody {
  if (!file) return { type: 'text', text };
  const { amoType, label, name } = fileInfo(type, file, messageId);
  if (!isTransferable(file)) {
    const title = [label, file.file_name].filter(Boolean).join(': ');
    return { type: 'text', text: [`[${title}, Telegram'da ko'ring]`, text].filter(Boolean).join(' ') };
  }
  return {
    type: amoType,
    text,
    media: mediaUrl,
    file_name: name,
    file_size: file.file_size,
    ...(file.duration === undefined ? {} : { media_duration: file.duration }),
  };
}

export function newMessage(input: OutgoingChatMessage): ChatEvent {
  const client = clientOf(input.chat);
  const event = baseEvent('new_message', input);
  event.payload.silent = input.silent;
  if (input.account.hasSource) {
    event.payload.source = { external_id: sourceIdOf(input.account.id) };
  }
  event.payload.sender = input.author === 'client' ? client : staffOf(input);
  // Kiruvchi xabarda receiver yuborilmaydi: amoCRM yo'nalishni shundan ajratadi.
  if (input.author !== 'client') event.payload.receiver = client;
  return event;
}

export function editMessage(input: MessageCore): ChatEvent {
  return baseEvent('edit_message', input);
}

/** Suhbatning amoCRM'ga beriladigan ID'si (CLAUDE.md, "Identifikatorlar"). */
export const conversationIdOf = (accountId: number, chatId: number): string =>
  `tg-${accountId}-${chatId}`;

/** Lichkaning amoCRM'dagi manbasi (Sources API `external_id`). */
export const sourceIdOf = (accountId: number): string => `tg-${accountId}`;

export function parseConversationId(
  id: string | undefined,
): { accountId: number; chatId: number } | undefined {
  const match = /^tg-(\d{1,15})-(\d{1,15})$/.exec(id ?? '');
  return match ? { accountId: Number(match[1]), chatId: Number(match[2]) } : undefined;
}

function baseEvent(type: ChatEvent['event_type'], input: MessageCore): ChatEvent {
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
      message: messageBody(input.content, input.messageId, input.mediaUrl),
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
