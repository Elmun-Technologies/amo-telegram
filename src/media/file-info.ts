import type { TelegramFile } from '../telegram/telegram.schema.js';

/** amoCRM Chat API'dagi fayl turlari. */
export type AmoFileType = 'picture' | 'video' | 'file' | 'audio' | 'voice';

/** Bot API bundan katta faylni bermaydi. */
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

const KINDS: Record<string, { amoType: AmoFileType; label: string; extension: string; mime: string }> = {
  photo: { amoType: 'picture', label: 'rasm', extension: 'jpg', mime: 'image/jpeg' },
  video: { amoType: 'video', label: 'video', extension: 'mp4', mime: 'video/mp4' },
  animation: { amoType: 'video', label: 'GIF', extension: 'mp4', mime: 'video/mp4' },
  video_note: { amoType: 'video', label: 'video xabar', extension: 'mp4', mime: 'video/mp4' },
  audio: { amoType: 'audio', label: 'audio', extension: 'mp3', mime: 'audio/mpeg' },
  voice: { amoType: 'voice', label: 'ovozli xabar', extension: 'ogg', mime: 'audio/ogg' },
};
const DOCUMENT = {
  amoType: 'file',
  label: 'fayl',
  extension: 'bin',
  mime: 'application/octet-stream',
} as const;

const MIME = /^[\w.+-]+\/[\w.+-]+$/;

/** @param type Telegram xabarining turi (`photo`, `document`, ...) */
export function fileInfo(type: string, file: TelegramFile, messageId: number) {
  const kind = KINDS[type] ?? DOCUMENT;
  return {
    amoType: kind.amoType,
    label: kind.label,
    name: file.file_name || `${type}-${messageId}.${kind.extension}`,
    // Turini mijozning ilovasi yozadi: HTTP sarlavhaga faqat to'g'ri formatdagisi qo'yiladi.
    mime: file.mime_type && MIME.test(file.mime_type) ? file.mime_type : kind.mime,
  };
}

/** amoCRM hajmni talab qiladi, shuning uchun hajmi noma'lum fayl ham uzatilmaydi. */
export const isTransferable = (file: TelegramFile): file is TelegramFile & { file_size: number } =>
  file.file_size !== undefined && file.file_size <= MAX_DOWNLOAD_BYTES;
