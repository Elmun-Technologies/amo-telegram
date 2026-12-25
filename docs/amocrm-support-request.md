# amoCRM support'ga ariza: Chat API kanalini ro'yxatdan o'tkazish

Asos: [Начало работы → Регистрация канала](https://www.amocrm.ru/developers/content/chats/chat-start).
Ko'rib chiqish muddati, hujjatga ko'ra: 1–3 ish kuni.

## Yuborishdan oldin to'ldiring

| Belgi | Nima | Qayerdan olinadi |
|---|---|---|
| `[[DOMAIN]]` | Servis domeni (HTTPS) | Serveringizga yo'naltirilgan subdomen. O'zgarsa, support'ga qayta yozish kerak |
| `[[ACCOUNT_ID]]` | amoCRM akkauntining raqamli ID'si | amoCRM sozlamalari yoki `GET /api/v4/account` → `id` |
| `[[EMAIL]]` | Xatolar uchun aloqa e-maili | Doim o'qiladigan pochta |
| `[[CLIENT_UUID]]` | Integratsiya ID'si | amoМаркет → ⋮ → «Создать интеграцию» (xususiy) → «Ключи и доступы» |
| `[[WIDGET_CODE]]` | Vidjet kodi | Integratsiyaga `widget.zip` yuklanadi (`npm run widget:build`), «Множественные источники» yoqiladi, keyin kod o'sha bo'limda chiqadi. Hali yo'q bo'lsa, 9-banddagi muqobil matnni qoldiring |

**Maxfiy kalitni (Secret key) va tokenlarni arizaga yozmang.** Ariza bilan `docs/assets/channel-icon.svg` faylini ilova qiling.

---

## Ariza matni (ko'chirib yuboring)

**Тема:** Регистрация приватного канала чатов для API чатов

Здравствуйте!

Просим зарегистрировать приватный канал для работы с API чатов. Разрабатываем интеграцию, которая передаёт в amoCRM личную переписку сотрудников с клиентами из Telegram. Подключение выполняется официальным способом: через бота, которого владелец аккаунта сам подключает к своему профилю (Telegram Bot API, Business Connection).

1. **Название сервиса:** TgDirect
2. **Webhook URL (версия хука v2):** `https://[[DOMAIN]]/webhooks/amocrm/:scope_id`
3. **Аккаунты, которым нужен доступ к каналу:** `[[ACCOUNT_ID]]` (gulfflavouruz.amocrm.ru)
4. **Функция «Написать первым»:** не нужна. Telegram Bot API не позволяет начать диалог по номеру телефона.
5. **Временное окно:** нужно.
   1. Размер окна: 86400 секунд (24 часа после последнего входящего сообщения клиента).
   2. Выбор шаблона после окончания окна: не нужен.
6. **E-mail для связи при ошибках:** `[[EMAIL]]`
7. **SVG-иконка:** во вложении (круг, 14×14 px, менее 1 КБ).
8. **client_uuid интеграции:** `[[CLIENT_UUID]]`
9. **Код виджета:** `[[WIDGET_CODE]]`
   _(если кода ещё нет: «Архив виджета пока не загружен, код пришлём дополнительно в этом обращении».)_
10. **Тиражирование на всех пользователей amoCRM:** на данном этапе не планируется, канал нужен для одного аккаунта.
11. **Хранит ли интеграция файлы:** нет. Ссылки на файлы временные, поэтому просим сохранять файлы на стороне amoCRM.
12. **Поддержка реакций:** нет.
13. **Поддержка цитирования сообщений:** нет.
14. **Поддержка голосовых сообщений:** да.
15. **Доступность канала в Kommo:** нет.
16. **Хуки о печатании:** не нужны.

Просим в ответе прислать ID канала, секретный ключ, символьный код канала, а также параметры бота канала (id, client_id, name).

Дополнительно просим уточнить:

- Планируем использовать несколько источников (по одному на каждый аккаунт Telegram, 2–3 источника) через API источников. Достаточно ли для этого приватной интеграции с загруженным архивом виджета (`"locations": ["lead_sources"]`) и включённой настройкой «Множественные источники»?
- Создаётся ли неразобранное, если первое сообщение в новом чате исходящее (сотрудник написал клиенту с телефона) и передано с `silent: false`?
- Приходит ли интеграции хук на исходящее сообщение, которое она сама передала от имени пользователя amoCRM (`sender.ref_id` пользователя)?
- В течение какого времени после получения сообщения amoCRM скачивает файл по ссылке из поля `media`?

Спасибо!

---

## Javob kelganda

- ID, maxfiy kalit va bot parametrlari **faqat serverdagi `.env`** ga yoziladi. Chatga, git'ga yoki hujjatga qo'ymang.
- Maxfiy kalit oshkor bo'lsa, support'dan yangisini so'rang.
