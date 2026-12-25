# amo-telegram

Telegram shaxsiy yozishmalarini (lichka) amoCRM bilan ikki tomonlama bog'laydi. Menejer mijozga amoCRM'dan javob beradi, xabar mijozga lichka egasi nomidan boradi. Telefondan yozilganlar ham amoCRM'ga tushadi.

Texnik qarorlar va ularning sabablari: [CLAUDE.md](CLAUDE.md).

## Cheklovlar

- Mijoz oxirgi marta yozganidan **24 soat** o'tgach, amoCRM'dan javob yuborilmaydi. Bu Telegram qoidasi. Menejer xato ko'radi va telefondan yozadi.
- Yangi odamga birinchi xabarni faqat telefondan yozish mumkin.
- Telegram'dan amoCRM'ga fayl 20 MB gacha, teskarisiga 50 MB gacha. Fayl izohi 1024 belgigacha.
- Bitta Telegram akkauntga bitta bot ulanadi.
- amoCRM'da xabar tahrirlansa yoki o'chirilsa, Telegram'da o'zgarmaydi.

## 1. Oldindan kerak bo'ladi

- Server: Ubuntu 24.04, 2 GB RAM, 20 GB disk, Docker va Compose plugin ([o'rnatish](https://docs.docker.com/engine/install/ubuntu/)).
- Domen yoki subdomen, A yozuvi serverga qaragan. 80, 443 portlar ochiq.
- Har lichka egasining roziligi: yozishmalari amoCRM'da va shu serverda saqlanishini bilishi kerak.

### Telegram

1. `@BotFather` da bot oching, sozlamasida **Secretary Mode** ni yoqing.
2. Ogohlantirishlar uchun guruh oching va botni qo'shing. Guruh ID'si [web.telegram.org](https://web.telegram.org) manzilining oxirida ko'rinadi, minus belgisi bilan (masalan, `-1001234567890`).

### amoCRM

1. Administrator bilan kiring: amoМаркет → ⋮ → «Создать интеграцию», xususiy integratsiya.
2. `widget/widget.zip` ni yuklang (`npm run widget:build` yasaydi), «Множественные источники» ni yoqing.
3. «Ключи» bo'limida uzoq muddatli token oling. U bir marta ko'rsatiladi.
4. [Tayyor ariza](docs/amocrm-support-request.md) bilan support'dan chat kanali so'rang. Javobda kanal ID'si, siri, kodi va bot ID'si keladi.

> **Diqqat.** Hujjatga ko'ra, xususiy integratsiya texnik bo'lmagan akkauntga ulanganda amoCRM texnik yordamidan voz kechish arizasi to'ldiriladi. Support o'sha akkauntda tizim xatolari bo'yicha murojaat qabul qilmaydi, to'lov va maslahat savollari bundan mustasno. **Bu qarorni qaytarib bo'lmaydi.** Ulashdan oldin support'dan aniqlashtiring.

## 2. O'rnatish

Repo yopiq bo'lsa, avval serverga faqat o'qish huquqli deploy key qo'shing.

```bash
git clone git@github.com:Elmun-Technologies/amo-telegram.git && cd amo-telegram
```

```bash
cp .env.example .env && chmod 600 .env
```

`.env` ni to'ldiring: har qatorning izohi bor. Kanal hali yo'q bo'lsa, `AMO_MODE=mock` qo'ying: xabarlar bazaga yoziladi, amoCRM'ga ketmaydi va keyin ham yuborilmaydi.

`.env` ning nusxasini parol menejerida saqlang. **`DATA_ENCRYPTION_KEY` yo'qolsa, backup'dagi matnlarni ham ochib bo'lmaydi.**

```bash
docker compose up -d --build
```

Javobda `"status":"ok"` chiqishi kerak (domenni o'zingiznikiga almashtiring):

```bash
curl https://crm.example.com/health
```

## 3. Ulash

Buyruqlar serverda, loyiha papkasida bajariladi.

1. Ogohlantirish chatini sinang:

   ```bash
   docker compose exec app node dist/cli/alert.js test
   ```

2. Telegram webhook'ini o'rnating:

   ```bash
   docker compose exec app node dist/cli/webhook.js set
   ```

3. amoCRM kanalini ulang. Integratsiya qayta o'rnatilsa, takrorlanadi:

   ```bash
   docker compose exec app node dist/cli/amo.js connect
   ```

4. Telefonda Telegram → **Settings → Chat Automation** bo'limida botni username'i bilan ulang. Faqat xabarlarga **javob berish** huquqini bering, o'chirish huquqi kerak emas.
5. 1–2 daqiqada ogohlantirish chatiga ruxsat etilmagan lichkaning Telegram ID'si keladi. Unga ruxsat bering:

   ```bash
   docker compose exec app node dist/cli/account.js allow --telegram-id ID --label "Sotuv 1"
   ```

6. Menejer ID'sini toping va lichkaga bog'lang:

   ```bash
   docker compose exec app node dist/cli/amo.js users
   ```

   ```bash
   docker compose exec app node dist/cli/amo.js bind --telegram-id ID --user AMO_USER_ID
   ```

Har yangi lichka uchun 4–6 qadamlar takrorlanadi. Holatni ko'rish:

```bash
docker compose exec app node dist/cli/account.js list
```

`AMO_MODE=mock` bo'lsa, 3 va 6-qadamlar kanal kelgach bajariladi. 5-qadamga `--subdomain gulfflavouruz` qo'shing.

## 4. Kuzatuv

Servis har daqiqada o'zini tekshiradi va ogohlantirish chatiga yozadi: lichka uzildi, javob huquqi yo'q, begona lichka ulandi, ishlar kechikyapti yoki bajarilmay qoldi, navbat yoki baza to'xtadi, Telegram webhook xatosi, amoCRM tokeni 14 kunda tugaydi, backup olinmadi. Hal bo'lmagan muammo kuniga bir marta eslatiladi.

**Server butunlay o'chsa, servis yoza olmaydi.** Buni tashqi monitoring kuzatadi (UptimeRobot, Better Stack yoki boshqasi):

| Sozlama | Qiymat |
|---|---|
| Tur | HTTP(S), GET |
| URL | `https://DOMEN/health` |
| Kutilgan kod | 200 (muammo bo'lsa, 503 qaytadi) |
| Oraliq | 1–5 daqiqa, timeout 15 soniya |
| Xabar berish | 2 marta ketma-ket xatodan keyin |
| Qayerga | SMS, qo'ng'iroq yoki e-mail. Telegram'ning o'ziga tayanmang |
| Qo'shimcha | SSL sertifikat muddati tekshiruvi |

Sozlagach, `docker compose stop app` bilan sinang va `docker compose start app` bilan qaytaring.

Loglar (xabar matni, ism va telefon yozilmaydi):

```bash
docker compose logs -f --tail 100 app
```

## 5. Bajarilmay qolgan ishlar

Xatoli ish ~15 daqiqa davomida 10 marta uriniladi, keyin chetga olinadi. amoCRM uzoqroq ishlamay tursa, tiklangach qaytaring:

```bash
docker compose exec app node dist/cli/dead-letters.js list
```

```bash
docker compose exec app node dist/cli/dead-letters.js retry --all
```

Menejer javoblari bu yo'l bilan qaytarilmaydi: u amoCRM'da xatoni ko'rgan va qayta yozgan bo'lishi mumkin, mijoz ikki marta olib qoladi.

## 6. Backup

Har kuni `backups/` ga olinadi, 14 kun saqlanadi (`BACKUP_KEEP_DAYS`). Xabar matnlari ichida shifrlangan.

**Nusxasi shu serverning o'zida qolsa, disk bilan birga yo'qoladi.** Boshqa mashinadan har kuni ko'chirib oling:

```bash
rsync -a --ignore-existing root@SERVER:~/amo-telegram/backups/ ./amo-backups/
```

Hoziroq backup olish (masalan, yangilashdan oldin):

```bash
docker compose exec backup sh /backup.sh now
```

Tiklash. Hozirgi baza o'chadi, `.env` da o'sha paytdagi `DATA_ENCRYPTION_KEY` turishi kerak:

```bash
sh deploy/restore.sh backups/FAYL.dump
```

Backup'dan keyingi yozuvlar bazada bo'lmaydi, lekin amoCRM'da turadi. Servis ishlamagan paytda amoCRM'da yozilgan javoblar mijozga **ketmagan**, ularni qo'lda tekshiring.

## 7. Yangilash

Avval backup oling, keyin:

```bash
git pull && docker compose up -d --build
```

Migratsiya o'zi bajariladi. Faqat `.env` o'zgargan bo'lsa, `docker compose up -d` yetadi.

## 8. Mijoz ma'lumotini o'chirish

Xabar matni 30 kundan keyin o'zi o'chadi (`DATA_RETENTION_DAYS`). Mijoz so'rasa, darhol o'chirish:

```bash
docker compose exec app node dist/cli/client.js find "Ism yoki @username"
```

```bash
docker compose exec app node dist/cli/client.js delete --telegram-id ID
```

amoCRM va Telegram'dagi nusxasini alohida o'chiring. Backup'dagi nusxa 14 kunda yo'qoladi. Eski backup tiklansa, buyruqni takrorlang.

## 9. Qo'lda tekshirish ro'yxati

Avval o'zingizning ikkinchi akkauntingiz bilan sinang, keyin real mijozlarga o'ting.

- [ ] Mijoz yozdi → amoCRM'da yangi so'rov, to'g'ri manba, 1–2 daqiqada lichka menejeriga biriktirildi.
- [ ] amoCRM'dan javob → mijozga lichka nomidan bordi, amoCRM'da «yetkazildi».
- [ ] Telefondan javob → amoCRM'da menejer xabari bo'lib ko'rindi, mijozga ikkinchi marta ketmadi.
- [ ] Telefondan yangi odamga birinchi xabar → amoCRM'da suhbat ochildi.
- [ ] Rasm, ovoz va fayl → ikkala tomonga ham o'tdi, ovoz ovoz bo'lib eshitildi.
- [ ] 2-lichka → alohida manba, o'z menejeri. Bitta mijoz ikkala lichkaga yozsa, suhbatlar aralashmadi.
- [ ] Server qayta yondi (`sudo reboot`) → servis o'zi ko'tarildi. O'chiq paytda yozilgan xabarlar ikkala tomonga yetib bordi, takrorlanmadi.
- [ ] 24 soatdan keyingi javob → amoCRM'da «24 soat o'tgan, telefondan yozing».
- [ ] Lichkadan bot uzildi → ogohlantirish chatiga xabar keldi. Qayta ulandi → «qayta ulandi».
- [ ] `docker compose stop app` → tashqi monitoring xabar berdi.
- [ ] Backup'dan sinov tiklash o'tdi.

Haqiqiy kanalda javobi aniqlanadigan texnik savollar: [CLAUDE.md → Real kanalda tekshiriladi](CLAUDE.md#real-kanalda-tekshiriladi).
