import type { FileRejectedError } from '../media/amo-files.js';
import type { SendFailure } from '../telegram/send-failure.js';

export type ReplyFailure =
  | SendFailure
  | FileRejectedError['reason']
  | 'no_conversation'
  | 'no_reply_right'
  | 'unsupported'
  | 'stale'
  | 'unavailable';

/** Menejer amoCRM'da xabar yonida ko'radigan matn. */
export const FAILURE_TEXTS: Record<ReplyFailure, string> = {
  window_closed: "24 soat o'tgan, telefondan yozing",
  not_connected: 'Lichka botga ulanmagan, telefondan yozing',
  no_reply_right: 'Botga javob berish huquqi berilmagan, telefondan yozing',
  no_conversation: "Telegram'da birinchi bo'lib amoCRM'dan yozib bo'lmaydi, telefondan yozing",
  blocked: 'Mijoz sizni bloklagan',
  too_long: 'Xabar 4096 belgidan uzun, qisqartirib yuboring',
  caption_too_long: 'Fayl izohi 1024 belgidan uzun, matnni alohida yuboring',
  file_too_large: 'Fayl 50 MB dan katta, telefondan yuboring',
  file_unavailable: "Fayl amoCRM'dan olinmadi, telefondan yuboring",
  voice_forbidden: 'Mijoz ovozli xabarlarni taqiqlagan, matn yoki fayl yuboring',
  unsupported: 'Bu turdagi xabar yuborilmaydi, telefondan yuboring',
  stale: "Xabar kechikib keldi va yuborilmadi. Kerak bo'lsa, qayta yuboring",
  rejected: 'Telegram xabarni qabul qilmadi, telefondan yozing',
  unavailable: 'Aloqa xatosi, xabar yuborilmadi. Birozdan keyin qayta yuboring',
  unknown: "Yetgani noma'lum. Qayta yuborishdan oldin Telegram'da tekshiring",
};
