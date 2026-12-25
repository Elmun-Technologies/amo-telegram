# amo-telegram

Loyihaning yagona bilim manbai. Arxitektura qarori o'zgarsa, shu fayl ham o'sha commit'da yangilanadi.

## Maqsad

Telegram shaxsiy yozishmalarini (lichka) Business bot orqali amoCRM bilan ikki tomonlama bog'lash. Menejer Telegram'ga kirmay, amoCRM'dan javob beradi. Telefondan yozilgan xabarlar ham amoCRM'ga tushadi.

- Birinchi foydalanuvchi: `gulfflavouruz.amocrm.ru`, 2–3 ta lichka.
- **Holat:** 6 bosqichning kodi tugadi. Hammasi faqat mock server bilan sinalgan. Keyingisi: amoCRM kanali kelgach, haqiqiy muhitda `README.md` dagi qo'lda tekshirish ro'yxati.

## Qilinmaydi

- Userbot/MTProto, ommaviy xabar yuborish, eski yozishmalar importi.
- Admin panel, billing, ro'yxatdan o'tish (`tenant_id` bor, xolos).
- Egasining tasdig'isiz deploy, push yoki real mijozga xabar.

## Ish tartibi

Bosqichma-bosqich. Har bosqich oxirida: testlar, natija, commit xabari taklifi, to'xtash. Rasmiy hujjat topshiriqqa zid bo'lsa, hujjat ustun va bu egasiga aytiladi.

| # | Bosqich | Tayyor bo'lish mezoni |
|---|---|---|
| 0 | Hujjatlar, reja, support arizasi, ikonka | Egasi tasdiqladi |
| 1 | Skelet: Docker, baza, migratsiya, config, `/health`, `lead_sources` vidjet arxivi | `docker compose up` ishlaydi, noto'g'ri config'da servis ishga tushmaydi |
| 2 | Telegram → baza | Ulanish, xabar yo'nalishi, idempotentlik testlari o'tadi |
| 3 | Baza → amoCRM (kanal bo'lmasa, mock) | Imzo hujjatdagi namunaga mos, kiruvchi va telefondan yozilganlar tushadi |
| 4 | amoCRM → Telegram | Javob, status, 24 soat xatosi, o'tkazib yuborilgan webhook'ni tiklash |
| 5 | Media, bir nechta lichka, menejerga bog'lash | 2-lichka alohida manba bo'lib ko'rinadi |
| 6 | Retry, ogohlantirish, backup, deploy, README | Qo'lda tekshirish ro'yxati to'liq o'tdi |

## Stack

Node.js 22, NestJS 12 (ESM, TypeScript strict), PostgreSQL 16, Docker Compose, Caddy (avtomatik HTTPS).

| Dependency | Sababi |
|---|---|
| `pg-boss` | PostgreSQL ustidagi navbat. `key_strict_fifo` suhbat ichida tartibni saqlaydi. Redis kerak emas |
| `pg` + `kysely` | Tipli SQL va o'rnatilgan migratsiya. ORM'ning yashirin xatti-harakati yo'q |
| `zod` | Config va tashqi payload validatsiyasi |
| `nestjs-pino`, `pino`, `pino-http` | Strukturali log, maydonlarni yashirish (redact) |

HTTP uchun Node'dagi `fetch`. Telegram kutubxonasi ishlatilmaydi: bizga ~10 metod kerak, `@grammyjs/types` 5.2.0 esa hujjatdan orqada (`can_delete_outgoing_messages`, hujjatda `can_delete_sent_messages`).

Test: `vitest` (Nest 12 kabi ESM bilan sozlamasiz ishlaydi). TypeScript **6.0** da qotirilgan: Nest CLI ham 6.0 ni ishlatadi, `ts-jest` va `typescript-eslint` hali 7 ni qo'llamaydi. ESM bo'lgani uchun lokal importlar `.js` bilan tugaydi.

## Arxitektura

Bitta jarayon (webhook + worker), bitta baza.

```
Telegram ──webhook──> tekshir → bazaga yoz + navbat (1 tranzaksiya) → 200
                                        │
                              worker: suhbat bo'yicha FIFO ──> amoCRM Chat API
amoCRM ───webhook──> imzo → bazaga yoz + navbat (1 tranzaksiya) → 200
                                        │
                              worker: suhbat bo'yicha FIFO ──> Telegram Bot API → status
```

Papkalar:

- `src/config`: env validatsiyasi (`loadConfig`). `src/database`: sxema tiplari, migratsiyalar. `src/health`, `src/logging`, `src/cli`.
- `src/telegram`: webhook, ulanishlar, ruxsat ro'yxati, Bot API klienti, xabar tahlili (sof funksiyalar `message.ts`, `send-failure.ts` da). `src/conversations`: worker'lar: Telegram → amoCRM (`telegram-event.processor`, `amo-delivery.service`), amoCRM → Telegram (`amo-reply.processor`), status va chat ID (`amo-sync.processor`), yo'qolgan hook'larni tiklash (`history-recovery.service`), so'rovni menejerga biriktirish (`request-assignment.service`). `src/amocrm`: webhook, imzo, Chat API va REST klientlari, payload (sof funksiyalar `signature.ts`, `chat-message.ts` da), kanalni ulash (`connect-channel`), lichkani manba va menejerga bog'lash (`bind-account`). `src/media`: imzoli havola, Telegram faylini uzatish, amoCRM faylini yuklash. `src/scheduling`: davriy vazifa. `src/queue`: pg-boss, urinishlar, dead-letter. `src/crypto`: shifrlash, sirni solishtirish.
- `test/{unit,integration,helpers}`, `widget/` (amoCRM arxivi), `deploy/` (Caddy), `docs/`.
- `src/alerts`: har daqiqadagi tekshiruv (`monitor.service`), shartlar sof funksiyalarda (`checks.ts`), takrorni tashlash (`problem-tracker.ts`). `src/privacy`: saqlash muddati, mijoz ma'lumotini topish va o'chirish. `deploy/`: Caddy, `backup.sh`, `restore.sh`. O'rnatish va ekspluatatsiya: `README.md`.

### Identifikatorlar

| Nima | Qiymat |
|---|---|
| Suhbat kaliti (baza) | `telegram_account_id + chat_id` |
| amoCRM `conversation_id` | `tg-{account}-{chat}` |
| amoCRM `msgid` | `tg-{account}-{chat}-{message_id}` |
| Manba `external_id` | `tg-{account}` (Sources API chegarasi 36 belgi, keyin o'zgarmaydi) |
| amoCRM `sender.id` (mijoz) | `tg-u-{user_id}`, lichkalar bo'ylab umumiy |
| amoCRM `sender.id` (menejer / kanal boti) | `tg-m-{account}` / `tg-b-{account}` |

Telegram ID'lari 52 bitgacha: bazada `bigint`.

### Ma'lumotlar modeli

- `tenants`: amoCRM subdomeni, `amojo_id`, `scope_id`, `history_from` (backup tiklangan vaqt).
- `telegram_accounts`: Telegram user ID, ruxsat, menejer (`amo_user_id`, `amojo_user_id`), manba. **Ruxsat ro'yxati shu jadval**, CLI orqali to'ldiriladi.
- `business_connections`: `connection_id`, `is_enabled`, huquqlar, sana. Bitta akkauntda bir nechta tarixiy yozuv, faoli bitta.
- `conversations`: kalit, amoCRM chat ID, `last_incoming_at`.
- `messages`: yo'nalish, manba, ikkala tomondagi ID, tur, status, xato, `deleted_at`. Unikal: `(conversation_id, telegram_message_id)` va `(tenant_id, amo_message_id)`.
- `inbound_events`: xom webhook'lar. Unikal: Telegram `update_id`, amoCRM `message.id`.
- `dead_letters`: urinishlari tugagan ishlar, sababi, ishning o'zi va navbat kaliti, qayta yuborilgan vaqti.

`*_enc` ustunlar shifrlangan. Mijoz ismi va telefoni alohida ustunda saqlanmaydi. `bigint` kodda `number` bo'lib o'qiladi, xavfsiz chegaradan oshsa xato beradi.

## Qarorlar va sabablari

1. **Xabar yo'nalishi.** `sender_business_bot` bor yoki `message_id` bizga ma'lum → o'zimiz yuborganmiz, tashlanadi (loop himoyasi). Aks holda `from.id` = akkaunt egasi → chiquvchi. Qolgani → mijozdan kiruvchi.
2. **Teskari loop.** amoCRM webhook'idagi `message.id` biz API orqali yuborgan xabarga tegishli bo'lsa, tashlanadi. Hujjat hook kelmasligini faqat kanal boti uchun kafolatlaydi, menejer (`ref_id`) nomidan yuborilganlar uchun emas. Hook bizning so'rovimiz javobidan oldin kelishi mumkin: shu suhbatda bir xil matnli telefon xabari 3 daqiqadan beri yuborilayotgan bo'lsa, hook kutadi.
3. **Telefondan yozilgan xabar** `sender.ref_id` = lichkaga bog'langan menejerning amojo ID'si bilan yuboriladi. `is_from_offline` (avto-javob, rejalashtirilgan) kanal boti nomidan.
4. **amoCRM webhook'i faqat bir marta yuboriladi, qayta urinish yo'q, javob chegarasi 5 soniya.** Shuning uchun servis ishga tushganda va davriy ravishda faol suhbatlar tarixi (`GET .../chats/{id}/history`) solishtiriladi. Topilgan yangi javob yuboriladi, 1 soatdan eskirgani yuborilmaydi: menejerga xato statusi ko'rsatiladi. Oraliq 5 daqiqa, faqat oxirgi 3 kunda faol suhbatlar, har birining oxirgi 50 xabari. Kerakli chat ID birinchi yetkazilgan xabardan 60 soniya keyin `POST /chats` orqali olinadi.
5. **24 soat.** Oldindan ulanish va `can_reply` tekshiriladi. Oyna lokal hisobga qarab bloklanmaydi: bot ulanishidan oldingi xabarlarni ko'rmaymiz, yakuniy hukm Telegram'niki. Rad javobi → `status_code: -1, error_code: 905` + «24 soat o'tgan, telefondan yozing».
6. **Noaniq natija** (so'rov ketdi, javob kelmadi): avtomatik qayta yuborilmaydi, chunki Telegram'da idempotentlik kaliti yo'q va mijoz ikki marta olishi mumkin. Menejerga «yetgani noma'lum» xatosi. 429, 5xx va ulanish o'rnatilmagan holatlar qayta uriniladi.
7. **Dead-letter.** `key_strict_fifo` da `failed` ish o'sha suhbatning keyingi ishlarini to'sadi. Shuning uchun urinishlarni `QueueService` o'zi sanaydi (`MAX_ATTEMPTS` = 10, ~15 daqiqa): oxirgisida ishni `dead_letters` ga yozib, navbatda yopadi. Jarayon oxirgi urinishda o'chib qolsa ham shu yo'l ishlaydi.
8. **Media diskda saqlanmaydi.** `/media/{xabar ID}.{muddat}.{imzo}` so'rov kelganda faylni Telegram'dan oqim bilan uzatadi, 24 soat amal qiladi. Bot token tashqariga chiqmaydi. Fayl doim `attachment` + `nosniff` bilan beriladi: uni begona odam yuborgan. Teskari yo'nalishda fayl xotiraga olinadi (50 MB gacha), faqat `amocrm.ru` va `amocrm.com` dan, har redirect alohida tekshiriladi (SSRF himoyasi).
9. **amoCRM REST uchun uzoq muddatli token** (xususiy integratsiya, 1 kundan 5 yilgacha). Refresh mantiqi kerak emas, muddati tugashidan oldin ogohlantirish kerak.
10. **Begona ulanish.** Bot API'da ulanishni bot tomonidan uzish metodi yo'q. Rad etish = xabarlar saqlanmaydi va uzatilmaydi, egasiga ogohlantirish ketadi.

11. **Saqlashda shifrlash** (Telegram ToS 4.4 talabi). Xabar matni va xom payload bazada AES-256-GCM bilan shifrlanadi, kalit bazadan alohida, `.env` da. Shuning uchun backup ichida ham matn shifrlangan. Telegram ID va lichka nomlari ochiq turadi.
12. **Saqlash muddati** (ToS 4.2). Xom webhook va xabar matni muddat tugagach tozalanadi, ID va statuslar qoladi. 30 kun (`DATA_RETENTION_DAYS`), har soatda. Bitta mijozni o'chirish: `client delete`. Webhook yozuvining ID'si qoladi: u takrordan himoya qiladi.

13. **Ulanish webhook'ning o'zida, navbatsiz saqlanadi**: keyingi xabar allaqachon yangi `connection_id` bilan kelishi mumkin. Notanish ulanish egasi `getBusinessConnection` orqali so'raladi, chunki lichka ro'yxatga ulanishdan keyin qo'shilsa, Telegram `business_connection` ni qayta yubormaydi. Telegram javob bermasa 500 qaytariladi va yangilanish qayta keladi.
14. **Tartib.** `setWebhook` da `max_connections: 1`: yangilanishlar ketma-ket keladi.
15. **CRM'ga olinmaydigan chatlar:** «Saqlangan xabarlar» va Telegram xizmat akkaunti (777000, kirish kodlari shu yerdan keladi).

16. **Yozish va amoCRM'ga yuborish bitta navbat ishida.** Avval bazaga yoziladi, keyin (tranzaksiyadan tashqarida) yuboriladi, shundan so'ng hodisa bajarilgan deb belgilanadi. `messages.status = delivered` va o'zgarmas `msgid` takror yuborishdan himoya qiladi.
17. **`silent`.** Mijoz xabari doim `false`. Telefondan yozilgani faqat suhbatning birinchi xabarida `false` (yangi so'rov ochilishi uchun), keyin `true`.
18. **amoCRM xatolari.** 400 → `PermanentError`, darhol `dead_letters`. Qolgan hammasi qayta uriniladi. Xato matniga javobning faqat `error`, `title`, `detail` maydonlari olinadi.
19. **Javob yuborish.** `sendMessage` dan oldin xabar `unknown` deb yoziladi: jarayon o'rtada o'chsa, keyingi urinish takrorlamaydi (6-qaror). Natija, hodisaning bajarilgani va status ishi bitta tranzaksiyada saqlanadi.
20. **Status alohida navbatda** (`amocrm-statuses`): amoCRM javob bermasa ham menejerning keyingi javoblari kutmaydi. Urinishlar tugasa ham menejerga xato ko'rsatiladi. Hamma xato `error_code: 905` va o'zbekcha matn bilan (`reply-failure.ts`).
21. **`AMO_MODE=mock`** da xabarlar `delivered` bo'ladi va keyin `live` ga o'tilganda amoCRM'ga yuborilmaydi.
22. **Yangi so'rov lichka menejeriga biriktiriladi.** Har daqiqada «Неразобранное» dagi chatlar o'qiladi, `origin.chat_id` bizning suhbatga mos kelsa, `amo_user_id` nomidan qabul qilinadi. Hook'ga emas, davriy tekshiruvga tayanadi: sdelka yopilgach qayta ochilgan so'rov ham topiladi. Birinchi xabardan keyin 1–2 daqiqa ketadi (chat ID 60 soniyadan keyin olinadi). Menejersiz lichkaning so'rovlariga tegilmaydi.
23. **Fayl uzatish.** Yuklab olish xatosi qayta uriniladi (mijozga hali hech narsa ketmagan), yuborish xatosi 6-qarorga bo'ysunadi. Telegram rasmni qabul qilmasa (o'lchami, >10 MB), hujjat bo'lib ketadi. Telegram'dagi 20 MB dan katta fayl o'rniga `[video: nomi, Telegram'da ko'ring]` boradi. Tahrirda fayl doim qayta yuboriladi: almashtirilganini bilib bo'lmaydi.
24. **Manba** (`source.external_id`) faqat `amo bind` bajarilgan lichkaga qo'shiladi.
25. **Ogohlantirish holatga qaraydi, hodisaga emas:** har daqiqada hamma shart qayta hisoblanadi. Yangi muammo, tuzalgani, 24 soatlik eslatma va soni oshgani (30 daqiqada bir) yuboriladi. Bajarilmagan tekshiruv «tuzaldi» deb hisoblanmaydi. Holat xotirada: qayta ishga tushsa, ochiq muammolar yana bir marta yoziladi.
26. **Menejer javobi dead-letter'dan qaytarilmaydi:** unga xato ko'rsatilgan, u qayta yozgan bo'lishi mumkin.
27. **Backup'ga navbat (`pgboss`) olinmaydi**, tiklashda `tenants.history_from` yangilanadi. Aks holda eski ish yoki amoCRM tarixi solishtirilishi mijozga allaqachon yetgan javobni qayta yuborardi. Shuning uchun faqat `deploy/restore.sh` bilan tiklanadi.

## Tashqi integratsiyalar

### Telegram Bot API (10.5 bo'yicha tekshirilgan, 2026-12-25)

- `@BotFather` da bot uchun **Secretary Mode** yoqiladi. Akkaunt egasiga Premium shart emas (2026-05-08 dan).
- Bitta akkauntga **bitta** business bot ulanadi. Boshqa bot ulangan bo'lsa, almashtirish kerak.
- Sozlama o'zgarsa, `connection_id` ham o'zgaradi.
- `allowed_updates`: `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`.
- Webhook 2xx olmasa, Telegram qayta yuboradi. Sarlavha: `X-Telegram-Bot-Api-Secret-Token`.
- Media xatolari (MTProto hujjatidan): `PHOTO_*`, `IMAGE_PROCESS_FAILED`, `MEDIA_CAPTION_TOO_LONG`, `VOICE_MESSAGES_FORBIDDEN`.
- Fayl: yuklab olish ≤ 20 MB; yuborish ≤ 50 MB, rasm ≤ 10 MB. Matn ≤ 4096, izoh ≤ 1024 belgi. Bitta chatga ~1 xabar/soniya.
- Xatolar (`tdlib/telegram-bot-api` manba kodidan, `Client.cpp`): `Bad Request: BUSINESS_PEER_USAGE_MISSING` (24 soat), `Bad Request: business connection not found`, `Forbidden: bot was blocked by the user`. Boshqa MTProto kodlari ham `Bad Request: KOD` bo'lib o'zgarishsiz keladi (`BUSINESS_PEER_INVALID`, `VOICE_MESSAGES_FORBIDDEN`).

### amoCRM Chat API (`amojo.amocrm.ru`)

- So'rov imzosi: HMAC-SHA1(`METHOD\nmd5(body)\nContent-Type\nDate\npath`), kichik harflarda. `path` GET parametrlarisiz. `Date` RFC 2822, imzo 15 daqiqa amal qiladi: har urinishda qayta hisoblanadi.
- Webhook: `/webhooks/amocrm/{scope_id}`. Imzo: `X-Signature` = HMAC-SHA1(xom body), shuning uchun Nest `rawBody: true` bilan ishga tushadi.
- Bir xil `msgid` ikki marta qabul qilinmaydi.
- Status: `POST /v2/origin/custom/{scope_id}/{msgid}/delivery_status`, maydonlar `status_code`, `error_code`, `error`.
- `silent: false` → so'rov (неразобранное) va bildirishnoma.
- Kanal arizasi: `docs/amocrm-support-request.md`.

### amoCRM REST va Sources API

- Chegara: integratsiyaga 7 so'rov/soniya. 429 dan keyin davom etilsa, 403 blok.
- **Sources API vidjet arxivisiz ishlamaydi**: `manifest.json` da `"locations": ["lead_sources"]`, sozlamada «Множественные источники». «Внешняя интеграция» turi mos emas, xususiy integratsiya kerak.
- Manba, menejerlar ro'yxati uchun token **administrator** nomidan bo'lishi kerak.
- Menejerlar: `GET /api/v4/users?with=amojo_id` (`amojo_id` null bo'lishi mumkin). Akkaunt: `GET /api/v4/account?with=amojo_id`.

## Env (faqat nomlar, qiymatlar `.env` da)

`NODE_ENV`, `PORT`, `LOG_LEVEL`, `DOMAIN`, `POSTGRES_PASSWORD`,
`DATABASE_URL`, `PUBLIC_BASE_URL`, `BACKUP_DIR` (Compose o'zi beradi),
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`,
`AMO_MODE` (`mock` yoki `live`; `live` da qolgan `AMO_*` lar majburiy), `AMO_SUBDOMAIN`, `AMO_ACCESS_TOKEN`, `AMO_CHANNEL_ID`, `AMO_CHANNEL_SECRET`, `AMO_CHANNEL_CODE`, `AMO_CHANNEL_BOT_ID`,
`DATA_ENCRYPTION_KEY`, `DATA_RETENTION_DAYS`, `BACKUP_KEEP_DAYS`, `MEDIA_URL_SECRET`, `ALERT_CHAT_ID`

## Xavfsizlik qoidalari

- Sirlar faqat `.env` da: git, log, chat va hujjatga tushmaydi.
- Imzo va secret `timingSafeEqual` bilan solishtiriladi.
- Logda xabar matni, telefon, ism va to'liq URL (token bo'lishi mumkin) bo'lmaydi: faqat ichki ID'lar.
- Botga faqat `can_reply` huquqi so'raladi. O'chirish huquqi so'ralmaydi.
- Telegram ToS 5.4: ma'lumot faqat shu xizmat uchun ishlatiladi; uchinchi tomonga (amoCRM ham) berish uchun foydalanuvchi ruxsati kerak; nima, qancha va nega saqlanishi ochiq aytiladi. Har lichka egasidan ulashdan oldin rozilik olinadi.

## Kod qoidalari

- `strict` TypeScript, `any` yo'q. Tashqi ma'lumot chegarada `zod` bilan tekshiriladi.
- Biznes mantiq (yo'nalish, imzo, xato tasnifi) sof funksiyalarda, HTTP va bazadan ajratilgan.
- Baza: `snake_case`, `timestamptz`, har jadvalda `tenant_id`. Migratsiya faqat oldinga.
- Commit: Conventional Commits.

## Testlar

- Unit: imzo, idempotentlik, loop himoyasi, xabar yo'nalishi, 24 soat xatosi.
- Imzo testi uchun etalon: «Пример по шагам» sahifasidagi 7 ta tayyor so'rov (`test/fixtures/amocrm-signatures.json`, undagi sir hujjatdagi ochiq namuna).
- Integratsion: haqiqiy PostgreSQL, ikkala API uchun lokal mock server (`test/helpers/{app,amo}.ts`, imzoni ilova kodidan mustaqil tekshiradi).

## Buyruqlar

```bash
npm ci
npm run typecheck
npm run test:unit
```

Integratsion testlar vaqtinchalik PostgreSQL konteynerini talab qiladi:

```bash
npm run test:db
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:54329/postgres npm test
docker stop amo-telegram-test-db
```

Butun stek (`cp .env.example .env` va qiymatlarni to'ldirgandan keyin; migratsiya o'zi yuradi):

```bash
docker compose up -d --build
curl https://$DOMAIN/health
```

Lichkaga ruxsat berish va webhook (serverda, stek ishlab turganda):

```bash
docker compose exec app node dist/cli/account.js allow --telegram-id ID --label "Sotuv 1" --subdomain mycompany
docker compose exec app node dist/cli/account.js list
docker compose exec app node dist/cli/webhook.js set
```

Kanalni ulash (`AMO_MODE=live`; integratsiya har qayta o'rnatilganda takrorlanadi, aks holda xabarlar yuborilmaydi):

```bash
docker compose exec app node dist/cli/amo.js connect
```

Lichkaga manba ochish va menejerni bog'lash (nom yoki menejer o'zgarsa, takrorlanadi):

```bash
docker compose exec app node dist/cli/amo.js users
docker compose exec app node dist/cli/amo.js bind --telegram-id ID --user AMO_USER_ID
```

Qolgan buyruqlar (`dead-letters`, `client`, `alert test`, backup va tiklash): `README.md`.

Lichkaning Telegram ID'si noma'lum bo'lsa: bot ulansin, rad etilgan ID ogohlantirish chatiga va logga chiqadi. Ruxsat berilgach 1 daqiqagacha kuchga kiradi.

Vidjet arxivi (`widget/widget.zip`): `npm run widget:build`.

## Ma'lum tuzoqlar

- Kysely 0.29 da `Migrator` va `Migration` `kysely/migration` dan import qilinadi.
- Caddy tashqariga faqat `/health`, `/webhooks/*`, `/media/*` ni ochadi. Yangi ochiq yo'l qo'shilsa, `deploy/Caddyfile` ham yangilanadi.
- Caddy 502 xatosini so'rov sarlavhalari bilan logga yozadi (webhook siri shu yerda chiqib ketgan edi). `deploy/Caddyfile` dagi log filtri olib tashlanmasin.
- Stiker, lokatsiya, kontakt va so'rovnoma amoCRM'ga matn bo'lib boradi (`[stiker 😀]`).
- Bir vaqtda 4 tagacha javob ishlanadi: eng yomon holatda (4 ta 50 MB fayl) ilova xotirasi ~450 MB ga oshadi, o'lchangan. Server 2 GB RAM bilan bo'lsin.
- amoCRM 15 daqiqadan uzoq ishlamasa, mijoz xabarlari `dead_letters` ga tushadi va `dead-letters retry --all` qo'lda bajariladi.
- Hujjatga ko'ra, texnik bo'lmagan akkauntga xususiy integratsiya ulash amoCRM texnik yordamidan qaytarib bo'lmaydigan voz kechishni talab qiladi.
- Fayl izohi 1024 belgidan uzun bo'lsa, xabar yuborilmaydi va menejerga xato ko'rsatiladi. Tugmalar matnga qator bo'lib qo'shiladi, iqtibos (`reply_to`) e'tiborsiz qoladi.
- «Написать первым» (suhbatsiz xabar) xato qaytaradi: Telegram telefon raqami bo'yicha yozishga ruxsat bermaydi.
- Status hujjati jadvalida `error_сode` dagi «с» kirillcha. Kodda lotincha `error_code` (namunadagidek).
- «Пример по шагам» status uchun eski `delivery_status` maydonini ko'rsatadi. To'g'risi `status_code` (2025-09-12 dan).
- amoCRM webhook'ida bitta xabarda media, matn va tugma birga kelishi mumkin. Bir nechta fayl alohida hook bo'lib keladi.
- amoCRM tahrir yoki o'chirish haqida hook hujjatlamagan: menejer amoCRM'da o'zgartirsa, Telegram'ga yetmaydi.
- Kartochkada yozishma tarixi sdelka yaratilishidan 24 soat oldingacha ko'rinadi.
- Business xabarga javob (reply) boshqa chatdagi xabarga bo'lmaydi.

## Real kanalda tekshiriladi

- [ ] Chiquvchi birinchi xabar (`silent: false`) неразобранное yaratadimi.
- [ ] `ref_id` bilan yuborilgan xabarga hook qaytadimi.
- [ ] Takroriy `msgid` ga qanday javob kodi keladi. 400 bo'lsa, timeout'dan keyingi qayta urinish yetib borgan xabarni xato deb belgilaydi: `amo-error.ts` da ajratish kerak.
- [ ] `POST /chats` mavjud chatning ID'sini o'zgartirishsiz qaytaradimi (mijoz ismi va so'rovga ta'sir qilmasligi kerak).
- [ ] Tarixdagi menejer xabarida `sender.client_id` yo'qligi (tiklash shunga tayanadi).
- [ ] Bir xil `sender.id` ikki manbada bitta kontaktga birlashadimi.
- [ ] amoCRM `media` havolasini 24 soat ichida yuklab oladimi.
- [ ] Hook'dagi `media` tokensiz ochiladimi va `amocrm.ru` dan tashqariga yo'naltirmaydimi (S3 bo'lsa, `amo-files.ts` ga domen qo'shiladi).
- [ ] Brauzerda yozilgan ovozli xabar Telegram'da ovoz bo'lib chiqadimi.
- [ ] So'rov qabul qilinganda (`accept`, `user_id`) sdelka mas'uli shu menejer bo'ladimi. Bo'lmasa, sdelkada `responsible_user_id` ni o'zgartirish kerak.

## Glossariy

- **Lichka:** bot ulangan Telegram shaxsiy akkaunt.
- **scope_id:** kanalning konkret akkauntga ulanishi, `{channel_id}_{amojo_id}`.
- **amojo_id:** akkaunt yoki foydalanuvchining chatlar servisidagi ID'si, REST ID'dan farqli.
- **Manba (источник):** amoCRM'da lichkani ajratuvchi yozuv.
- **Неразобранное:** hali menejer qabul qilmagan kiruvchi so'rov.
