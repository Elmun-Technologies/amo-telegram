import { z } from 'zod';

const optionalText = z
  .string()
  .nullish()
  .transform((value) => value || undefined);

const buttons = z.array(z.array(z.object({ text: z.string(), url: optionalText })));

/** amoCRM'da yozilgan xabar. Webhook va tarix (history) bir xil ko'rinishga keltiriladi. */
export const replySchema = z.object({
  conversation: z.object({ id: z.guid(), client_id: optionalText }),
  timestamp: z.number(),
  message: z.object({
    id: z.guid(),
    client_id: optionalText,
    type: z.string(),
    text: optionalText,
    media: optionalText,
    file_name: optionalText,
    // Tugmalar o'qilmasa ham matn yetib borishi kerak.
    markup: z.object({ buttons }).optional().catch(undefined),
  }),
});
export type AmoReply = z.infer<typeof replySchema>;

/** "Menejer yozmoqda" va reaksiya hook'larida `message` yo'q, `action` bor. */
export const hookSchema = z.object({ message: replySchema.optional() });

const participant = z.object({ client_id: optionalText });

export const historySchema = z.object({
  messages: z.array(
    replySchema.omit({ conversation: true }).extend({ sender: participant.optional() }),
  ),
});
export type HistoryMessage = z.infer<typeof historySchema>['messages'][number];

/** Biz API orqali yuborgan xabarlarning `client_id` si shu bilan boshlanadi. */
export const isOwnMessage = (clientId: string | undefined): boolean =>
  clientId?.startsWith('tg-') ?? false;

/** Business bot matnli tugma yubora olmaydi, shuning uchun tugmalar matn bo'lib qo'shiladi. */
export function replyText({ message }: AmoReply): string {
  const lines = (message.markup?.buttons ?? [])
    .flat()
    .map(({ text, url }) => (url ? `• ${text}: ${url}` : `• ${text}`));
  return [message.text, lines.join('\n')].filter(Boolean).join('\n\n');
}
