import { createHash, createHmac } from 'node:crypto';

export const AMOJO_ID = '52e591f7-c98f-4255-8495-827210138c81';
export const CHANNEL = {
  id: '344a5002-f8ca-454d-af3d-396180102ac7',
  secret: 'kanal-siri',
  botId: 'f1910c7f-b1e0-4184-bd09-c7def2a9109a',
};
export const SCOPE = `${CHANNEL.id}_${AMOJO_ID}`;

const hmac = (value: string) => createHmac('sha1', CHANNEL.secret).update(value).digest('hex');

/** So'rov imzosini ilova kodidan mustaqil hisoblaydi. */
export function isSigned(
  method: string,
  url: string,
  headers: Record<string, unknown>,
  body: string,
): boolean {
  const md5 = createHash('md5').update(body).digest('hex');
  const path = url.split('?')[0];
  const signature = hmac(`${method}\n${md5}\n${headers['content-type']}\n${headers['date']}\n${path}`);
  const age = Math.abs(Date.now() - Date.parse(String(headers['date'])));
  return headers['content-md5'] === md5 && headers['x-signature'] === signature && age < 60_000;
}

/** amoCRM webhook'i imzosi. */
export const signHook = (body: string): string => hmac(body);
