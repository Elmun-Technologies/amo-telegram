/** Qayta urinish befoyda: ish darhol dead_letters ga o'tadi, suhbat kutib qolmaydi. */
export class PermanentError extends Error {
  override readonly name = 'PermanentError';
}
