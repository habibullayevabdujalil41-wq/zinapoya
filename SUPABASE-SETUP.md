# Zinapoya administrator sahifasini sozlash

Administrator sahifasi `/admin.html` manzilida ochiladi. Ommaviy ro‘yxatdan o‘tish yo‘q: yagona administrator `ADMIN_EMAIL` va `ADMIN_PASSWORD` orqali belgilanadi, so‘ng tizimga kirib qurilmasiga passkey qo‘shadi.

## 1. Supabase ma’lumotlar bazasini yaratish

1. [supabase.com](https://supabase.com) saytida loyiha oching.
2. Loyihada **SQL Editor** bo‘limini oching.
3. Ushbu repozitoriydagi `supabase/schema.sql` fayl mazmunini SQL Editor’ga qo‘yib, **Run** ni bosing.
4. **Project Settings → API** (yoki **Data API**) bo‘limidan **Project URL** va `service_role` maxfiy kalitini oling. Bu kalit maxfiy bo‘lishi va ommaga ko‘rinmasligi kerak. `anon` kalitidan foydalanmang.

## 2. Vercel muhit sozlamalari

Vercel’da loyihangizni ochib, **Settings → Environment Variables** bo‘limida quyidagi qiymatlarni **Production** muhitiga kiriting:

| Nomi | Qiymati |
|---|---|
| `SUPABASE_URL` | Supabase Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase `service_role` maxfiy kaliti |
| `ADMIN_EMAIL` | Administrator email manzili |
| `ADMIN_PASSWORD` | Kamida 12 belgili, topish qiyin parol |
| `SESSION_SECRET` | Kamida 32 belgili maxfiy kalit |
| `SITE_ORIGIN` | Sayt manzili, masalan `https://zinapoya-sayt.vercel.app` |
| `BOT_TOKEN` | Telegram BotFather bergan bot token |
| `CHAT_ID` | Telegram chat ID |

`SITE_ORIGIN` qiymatiga sahifa yo‘lini yoki oxirida `/` belgisini qo‘shmang. Sayt domeni o‘zgarsa, bu qiymatni ham yangilang.

`SESSION_SECRET` uchun PowerShell’da quyidagi buyruqni ishga tushirib, chiqqan qiymatni Vercel’ga kiriting. Uni boshqa joyga yubormang:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
[Convert]::ToBase64String($bytes)
$rng.Dispose()
```

So‘ng **Deployments → Redeploy** ni bosib, saytni yangilang. Maxfiy kalitlarni HTML, JavaScript, GitHub yoki ushbu hujjatga yozmang.

## 3. Administrator va Passkey

1. `https://saytingiz-manzili/admin.html` manzilini oching.
2. `ADMIN_EMAIL` va `ADMIN_PASSWORD` bilan kiring.
3. **Bu qurilmada biometrik passkey yoqish** tugmasini bosib, Windows Hello, Touch ID yoki Android qurilmasidagi tasdiqlashni yakunlang.
4. Keyingi kirishda emailingizni yozib, Face ID / Windows Hello / Android tugmasini bosing. Ishlamasa, parol bilan kirish imkoniyati saqlanadi.

Passkey qurilmangizda yaratiladi va tasdiqlashni shu qurilma bajaradi. Server faqat ochiq kalitni saqlaydi. Biometrik ma’lumot serverga yuborilmaydi.

## Ma’lumotlar himoyasi

Supabase jadvallarida Row Level Security yoqilgan va ommaviy kirish yopilgan. Brauzer faqat Vercel API bilan gaplashadi; Supabase maxfiy kaliti faqat server muhitida turadi.
