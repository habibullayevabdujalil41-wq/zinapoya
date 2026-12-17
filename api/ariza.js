const allowedCourses = new Set([
  'Ingliz tili va IELTS',
  'Rus tili',
  'Frontend dasturlash',
  'Grafik dizayn',
  'Matematika',
  'Fizika',
]);

function isValidName(value) {
  return typeof value === 'string'
    && value.trim().length >= 2
    && value.trim().length <= 80
    && /^[\p{L}\p{M} .'-]+$/u.test(value.trim());
}

function isValidPhone(value) {
  if (typeof value !== 'string' || value.length > 25 || !/^\+?[\d\s().-]+$/.test(value.trim())) {
    return false;
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 15;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, error: 'Faqat POST so‘rovi qabul qilinadi.' });
  }

  const { name, phone, course, website } = req.body || {};
  if (typeof website === 'string' && website.trim()) {
    return res.status(200).json({ success: true });
  }
  if (!isValidName(name)) {
    return res.status(400).json({ success: false, error: 'Ismingizni to‘g‘ri kiriting.' });
  }
  if (!isValidPhone(phone)) {
    return res.status(400).json({ success: false, error: 'Telefon raqamingizni to‘g‘ri kiriting.' });
  }
  if (typeof course !== 'string' || !allowedCourses.has(course)) {
    return res.status(400).json({ success: false, error: 'Ro‘yxatdan kursni tanlang.' });
  }

  const { BOT_TOKEN, CHAT_ID } = process.env;
  if (!BOT_TOKEN || !CHAT_ID) {
    console.error('Telegram bot sozlamalari kiritilmagan.');
    return res.status(500).json({ success: false, error: 'Server sozlamalari tayyor emas. Keyinroq urinib ko‘ring.' });
  }

  try {
    const telegramResponse = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: `Yangi ariza\nIsm: ${name.trim()}\nTelefon: ${phone.trim()}\nKurs: ${course}`,
      }),
    });
    const telegramResult = await telegramResponse.json();

    if (!telegramResponse.ok || telegramResult.ok !== true) {
      console.error('Telegram arizani qabul qilmadi.');
      return res.status(502).json({ success: false, error: 'Arizani yuborishda xatolik yuz berdi. Birozdan so‘ng urinib ko‘ring.' });
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Telegram xizmatiga ulanish muvaffaqiyatsiz tugadi.', error);
    return res.status(502).json({ success: false, error: 'Hozir arizani yuborib bo‘lmadi. Birozdan so‘ng urinib ko‘ring.' });
  }
};
