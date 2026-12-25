import { z } from 'zod';
import { PermanentError } from '../queue/permanent-error.js';

const bodySchema = z.object({
  error: z.string().optional(),
  title: z.string().optional(),
  detail: z.string().optional(),
});

/**
 * Javobdan faqat xato maydonlari olinadi: to'liq body'da biz yuborgan xabar matni bo'lishi mumkin.
 * 400 qayta urinishda o'zgarmaydi. Qolganlari (403 imzo yoki soat, 429, 5xx) tuzalishi mumkin.
 */
export async function amoError(operation: string, response: Response): Promise<Error> {
  const body = bodySchema.safeParse(await response.json().catch(() => undefined));
  const details = body.success
    ? [body.data.error, body.data.title, body.data.detail].filter(Boolean).join('; ').slice(0, 200)
        // Xatoda faylga imzoli havolamiz takrorlanishi mumkin.
        .replace(/\/media\/\S+/g, '/media/[yashirilgan]')
    : '';
  const message = `amoCRM ${operation}: ${response.status}${details && ` (${details})`}`;
  return response.status === 400 ? new PermanentError(message) : new Error(message);
}
