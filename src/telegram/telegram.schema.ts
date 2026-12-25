import { z } from 'zod';

const id = z.number().int();
const user = z.object({ id });

export const businessConnectionSchema = z.object({
  id: z.string().min(1),
  user,
  user_chat_id: id,
  date: id,
  is_enabled: z.boolean(),
  rights: z.object({ can_reply: z.boolean().optional() }).optional(),
});
export type BusinessConnection = z.infer<typeof businessConnectionSchema>;

const chat = z.object({
  id,
  type: z.string(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});

const file = z.object({
  file_id: z.string(),
  file_unique_id: z.string(),
  file_name: z.string().optional(),
  mime_type: z.string().optional(),
  file_size: z.number().optional(),
  duration: z.number().optional(),
});
export type TelegramFile = z.infer<typeof file>;

/** Notanish maydonlar saqlanadi: qo'llab-quvvatlanmagan tur ham jim yo'qolmasligi kerak. */
export const messageSchema = z.looseObject({
  message_id: id,
  business_connection_id: z.string().min(1),
  date: id,
  edit_date: id.optional(),
  chat,
  from: user.optional(),
  sender_business_bot: user.optional(),
  is_from_offline: z.boolean().optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z.array(file).optional(),
  video: file.optional(),
  document: file.optional(),
  audio: file.optional(),
  voice: file.optional(),
  video_note: file.optional(),
  animation: file.optional(),
  sticker: z.object({ emoji: z.string().optional() }).optional(),
  contact: z
    .object({ phone_number: z.string(), first_name: z.string(), last_name: z.string().optional() })
    .optional(),
  location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  venue: z.object({ title: z.string(), address: z.string() }).optional(),
  poll: z.object({ question: z.string() }).optional(),
  dice: z.object({ emoji: z.string(), value: z.number() }).optional(),
});
export type TelegramMessage = z.infer<typeof messageSchema>;

const deletedMessagesSchema = z.object({
  business_connection_id: z.string().min(1),
  chat,
  message_ids: z.array(id),
});

export const updateSchema = z.object({
  update_id: id,
  business_connection: businessConnectionSchema.optional(),
  business_message: messageSchema.optional(),
  edited_business_message: messageSchema.optional(),
  deleted_business_messages: deletedMessagesSchema.optional(),
});
export type TelegramUpdate = z.infer<typeof updateSchema>;

/** Webhook'da faqat manzil tekshiriladi. Mazmunni worker tahlil qiladi, u yerda xato yo'qolmaydi. */
const addressed = z.object({ business_connection_id: z.string().min(1), chat });
export const envelopeSchema = z.object({
  update_id: id,
  business_connection: businessConnectionSchema.optional(),
  business_message: addressed.optional(),
  edited_business_message: addressed.optional(),
  deleted_business_messages: addressed.optional(),
});

export const ALLOWED_UPDATES = [
  'business_connection',
  'business_message',
  'edited_business_message',
  'deleted_business_messages',
] as const;
