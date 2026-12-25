const DOWNLOAD_TIMEOUT_MS = 40_000;
const MAX_REDIRECTS = 3;
/** Bot API bundan katta faylni qabul qilmaydi. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Qayta urinish foyda bermaydigan sabablar. */
export class FileRejectedError extends Error {
  override readonly name = 'FileRejectedError';

  constructor(readonly reason: 'file_too_large' | 'file_unavailable') {
    super(reason);
  }
}

const AMO_HOST = /(^|\.)amocrm\.(ru|com)$/;

/** Hook'dagi havola serverni ichki tarmoqqa yo'naltira olmasin (SSRF). */
export function isAmoUrl({ protocol, hostname, port, username }: URL): boolean {
  return protocol === 'https:' && port === '' && username === '' && AMO_HOST.test(hostname);
}

/** amoCRM'dagi faylni xotiraga oladi, diskka yozilmaydi. */
export class AmoFiles {
  constructor(private readonly isTrusted: (url: URL) => boolean = isAmoUrl) {}

  async download(link: string, maxBytes = MAX_UPLOAD_BYTES): Promise<Blob> {
    const response = await this.open(link, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS));
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      // Sikldan chiqish yuklab olishni ham to'xtatadi.
      if (size > maxBytes) throw new FileRejectedError('file_too_large');
      chunks.push(chunk);
    }
    if (size === 0) throw new FileRejectedError('file_unavailable');
    return new Blob(chunks, { type: response.headers.get('content-type') ?? '' });
  }

  private async open(link: string, signal: AbortSignal): Promise<Response> {
    let url = URL.parse(link);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!url || !this.isTrusted(url)) throw new FileRejectedError('file_unavailable');
      // Har bir yo'naltirish ham tekshiriladi, shuning uchun fetch o'zi ergashmaydi.
      const response = await fetch(url, { redirect: 'manual', signal });
      if (response.ok) return response;

      await response.body?.cancel();
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        url = URL.parse(location, url.href);
        continue;
      }
      const temporary = response.status >= 500 || [408, 425, 429].includes(response.status);
      if (temporary) throw new Error(`amoCRM fayl: ${response.status}`);
      throw new FileRejectedError('file_unavailable');
    }
    throw new FileRejectedError('file_unavailable');
  }
}
