import { afterAll, describe, expect, it } from 'vitest';
import { AmoFiles, isAmoUrl } from '../../src/media/amo-files.js';
import { fileInfo } from '../../src/media/file-info.js';
import { MediaLinks } from '../../src/media/media-links.js';
import { Cleanup, type Reply, startServer } from '../helpers/app.js';

const cleanup = new Cleanup();
afterAll(() => cleanup.run());

describe('fayl havolasi', () => {
  const links = new MediaLinks('https://crm.example.com', 's'.repeat(32));
  const token = (now?: number) => links.create(42, now).replace('https://crm.example.com/media/', '');
  const HOUR = 3_600_000;

  it('24 soat amal qiladi', () => {
    const now = Date.now();
    expect(links.verify(token(now), now + 23 * HOUR)).toBe(42);
    expect(links.verify(token(now), now + 25 * HOUR)).toBeUndefined();
  });

  it("o'zgartirilgan, boshqa sir bilan va noto'g'ri formatdagisi rad etiladi", () => {
    const [id, expires, signature] = token().split('.');
    const other = new MediaLinks('https://crm.example.com', 'x'.repeat(32));
    expect(other.verify(token())).toBeUndefined();
    for (const bad of [
      `43.${expires}.${signature}`,
      `${id}.${Number(expires) + 1}.${signature}`,
      `${id}.${expires}`,
      `${id}.${expires}.`,
      '',
      '../42',
    ]) {
      expect(links.verify(bad)).toBeUndefined();
    }
  });
});

describe('fileInfo', () => {
  it("mijoz yozgan MIME turi HTTP sarlavhani buza olmaydi", () => {
    const file = { file_id: 'f', file_unique_id: 'f' };
    const mime = (mime_type?: string) => fileInfo('document', { ...file, mime_type }, 1).mime;
    expect(mime('application/pdf')).toBe('application/pdf');
    expect(mime('text/html\r\nSet-Cookie: a=b')).toBe('application/octet-stream');
    expect(mime()).toBe('application/octet-stream');
  });
});

describe("amoCRM'dan yuklash", () => {
  it.each([
    ['https://amojo.amocrm.ru/attachments/image.jpg', true],
    ['https://drive-b.amocrm.ru/x', true],
    ['http://amojo.amocrm.ru/x', false],
    ['https://amojo.amocrm.ru:8443/x', false],
    ['https://amojo.amocrm.ru@127.0.0.1/x', false],
    ['https://user@amojo.amocrm.ru/x', false],
    ['https://evilamocrm.ru/x', false],
    ['https://amocrm.ru.evil.com/x', false],
    ['https://169.254.169.254/latest/meta-data', false],
    ['file:///etc/passwd', false],
  ])('%s → %s', (link, expected) => {
    expect(isAmoUrl(new URL(link))).toBe(expected);
  });

  const files = new AmoFiles((url) => url.hostname === '127.0.0.1');
  const serve = async (reply: (path: string) => Reply) => {
    const paths: string[] = [];
    const url = await startServer(cleanup, (request) => {
      paths.push(request.url!);
      return reply(request.url!);
    });
    return { url, paths };
  };
  const redirect = (location: string): Reply => ({ status: 302, body: {}, headers: { location } });
  const content = (text: string): Reply => ({
    status: 200,
    body: Buffer.from(text),
    headers: { 'content-type': 'image/png' },
  });

  it("yo'naltirishga ergashadi, turini saqlaydi", async () => {
    const { url } = await serve((path) => (path === '/a' ? redirect('/b') : content('rasm')));
    const blob = await files.download(`${url}/a`);
    expect(blob.type).toBe('image/png');
    expect(await blob.text()).toBe('rasm');
  });

  it("begona manzilga yo'naltirilsa, u yerga so'rov ketmaydi", async () => {
    const inner = await serve(() => content('ichki'));
    const { url } = await serve(() => redirect(inner.url.replace('127.0.0.1', 'localhost')));
    await expect(files.download(url)).rejects.toMatchObject({ reason: 'file_unavailable' });
    expect(inner.paths).toEqual([]);
  });

  it("cheksiz yo'naltirish to'xtaydi", async () => {
    const { url, paths } = await serve(() => redirect('/a'));
    await expect(files.download(url)).rejects.toMatchObject({ reason: 'file_unavailable' });
    expect(paths).toHaveLength(4);
  });

  it("chegaradan katta fayl to'liq yuklanmaydi", async () => {
    const { url } = await serve(() => content('x'.repeat(101)));
    await expect(files.download(url, 100)).rejects.toMatchObject({ reason: 'file_too_large' });
    await expect(files.download(url, 101)).resolves.toMatchObject({ size: 101 });
  });

  it('5xx qayta uriniladi, 404 yo\'q', async () => {
    const { url } = await serve((path) => ({ status: Number(path.slice(1)), body: {} }));
    await expect(files.download(`${url}/503`)).rejects.not.toHaveProperty('reason');
    await expect(files.download(`${url}/404`)).rejects.toHaveProperty('reason', 'file_unavailable');
  });
});
