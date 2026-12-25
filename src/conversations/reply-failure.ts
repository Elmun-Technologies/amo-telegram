import type { SendFailure } from '../telegram/send-failure.js';

export type ReplyFailure =
  | SendFailure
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
  unsupported: 'Fayl yuborish hali ishlamaydi, telefondan yuboring',
  stale: "Xabar kechikib keldi va yuborilmadi. Kerak bo'lsa, qayta yuboring",
  rejected: 'Telegram xabarni qabul qilmadi, telefondan yozing',
  unavailable: 'Telegram bilan aloqa yo\'q, xabar yuborilmadi',
  unknown: "Yetgani noma'lum. Qayta yuborishdan oldin Telegram'da tekshiring",
};
