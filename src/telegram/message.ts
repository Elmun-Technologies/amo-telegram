import type { TelegramFile, TelegramMessage } from './telegram.schema.js';

export type Sender = 'client' | 'phone' | 'bot';

/**
 * Xabarni kim yozgan (CLAUDE.md, 1-qaror).
 * `bot` = o'zimiz Business bot orqali yuborganmiz: qayta ishlansa, xabar aylanib qoladi.
 */
export function detectSender(
  message: Pick<TelegramMessage, 'from' | 'sender_business_bot'>,
  ownerId: number,
): Sender {
  if (message.sender_business_bot) return 'bot';
  return message.from?.id === ownerId ? 'phone' : 'client';
}

/** Telegram'ning rasmiy xizmat akkaunti: kirish kodlari shu yerdan keladi. */
const TELEGRAM_SERVICE_ID = 777000;

/** Mijoz bo'lmagan chatlar: "Saqlangan xabarlar", Telegram xizmati, shaxsiy bo'lmagan chatlar. */
export function isClientChat(chat: { id: number; type: string }, ownerId: number): boolean {
  return chat.type === 'private' && chat.id !== ownerId && chat.id !== TELEGRAM_SERVICE_ID;
}

export interface MessageContent {
  type: string;
  text: string;
  file?: TelegramFile;
}

const FILE_TYPES = ['animation', 'video', 'document', 'audio', 'voice', 'video_note'] as const;

/** Maxsus ishlov berilmagan turlar. Ro'yxatda yo'q yangi tur umumiy matn oladi. */
const PLACEHOLDERS: Record<string, string> = {
  paid_media: 'pullik media',
  rich_message: 'formatlangan xabar',
  widget: 'vidjet',
  story: 'istoriya',
  checklist: "vazifalar ro'yxati",
  game: "o'yin",
  invoice: "to'lov hisobi",
  gift: "sovg'a",
  unique_gift: "sovg'a",
  giveaway: "sovrin o'yini",
  pinned_message: 'xabar qadab qo\'yildi',
};

/** Hech bir xabar jim yo'qolmaydi: qo'llab-quvvatlanmagan tur o'rniga "[stiker]" kabi matn ketadi. */
export function extractContent(message: TelegramMessage): MessageContent {
  if (message.text !== undefined) return { type: 'text', text: message.text };

  const caption = message.caption ?? '';
  const photo = message.photo?.reduce((best, size) =>
    (size.file_size ?? 0) >= (best.file_size ?? 0) ? size : best,
  );
  if (photo) return { type: 'photo', text: caption, file: photo };
  // Tartib muhim: animation bilan birga document ham keladi, venue bilan birga location ham.
  for (const type of FILE_TYPES) {
    const file = message[type];
    if (file) return { type, text: caption, file };
  }

  const { sticker, contact, venue, location, poll, dice } = message;
  if (sticker) return placeholder('sticker', ['stiker', sticker.emoji].filter(Boolean).join(' '));
  if (contact) {
    const name = [contact.first_name, contact.last_name].filter(Boolean).join(' ');
    return placeholder('contact', `kontakt: ${name}, ${contact.phone_number}`);
  }
  const point = location && `https://maps.google.com/?q=${location.latitude},${location.longitude}`;
  if (venue) return placeholder('venue', `joy: ${venue.title}, ${venue.address}`, point);
  if (point) return placeholder('location', 'lokatsiya', point);
  if (poll) return placeholder('poll', `so'rovnoma: ${poll.question}`);
  if (dice) return placeholder('dice', `${dice.emoji} ${dice.value}`);

  for (const [type, label] of Object.entries(PLACEHOLDERS)) {
    if (type in message) return placeholder(type, label, caption);
  }
  return placeholder('unsupported', "qo'llab-quvvatlanmaydigan xabar, Telegram'da ko'ring", caption);
}

const placeholder = (type: string, label: string, extra = ''): MessageContent => ({
  type,
  text: [`[${label}]`, extra].filter(Boolean).join(' '),
});
