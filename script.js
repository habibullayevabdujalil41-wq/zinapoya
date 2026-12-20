const tabs = document.querySelectorAll('.tabs button');

tabs.forEach((button) => {
  button.addEventListener('click', () => {
    tabs.forEach((tab) => tab.setAttribute('aria-pressed', String(tab === button)));
    document.querySelectorAll('[data-c]').forEach((card) => {
      card.hidden = button.dataset.f !== 'all' && card.dataset.c !== button.dataset.f;
    });
  });
});

const menuButton = document.querySelector('.menu-toggle');
const links = document.querySelector('.links');

menuButton.addEventListener('click', () => {
  const isOpen = menuButton.getAttribute('aria-expanded') === 'true';
  menuButton.setAttribute('aria-expanded', String(!isOpen));
  menuButton.setAttribute('aria-label', isOpen ? 'Menyuni ochish' : 'Menyuni yopish');
  links.classList.toggle('open', !isOpen);
});

links.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    links.classList.remove('open');
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Menyuni ochish');
  });
});

const form = document.getElementById('f');
const status = document.getElementById('ok');
const submitButton = form.querySelector('button[type="submit"]');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = '';

  const data = Object.fromEntries(new FormData(form).entries());
  const name = String(data.name || '').trim();
  const phone = String(data.phone || '').trim();
  const digits = phone.replace(/\D/g, '');

  if (name.length < 2 || name.length > 80 || !/^[\p{L}\p{M} .'-]+$/u.test(name)) {
    status.textContent = 'Ismingizni to‘g‘ri kiriting.';
    form.elements.name.focus();
    return;
  }
  if (!/^\+?[\d\s().-]+$/.test(phone) || digits.length < 9 || digits.length > 15) {
    status.textContent = 'Telefon raqamingizni to‘g‘ri kiriting.';
    form.elements.phone.focus();
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = 'Yuborilmoqda...';

  try {
    const response = await fetch('/api/ariza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('Serverdan noto‘g‘ri javob keldi. Keyinroq urinib ko‘ring.');
    }

    if (!response.ok || result.success !== true) {
      throw new Error(result.error || 'Arizani yuborib bo‘lmadi. Qayta urinib ko‘ring.');
    }

    status.textContent = result.telegramNotified
      ? 'Rahmat! Arizangiz qabul qilindi.'
      : 'Rahmat! Arizangiz qabul qilindi, lekin Telegramga xabar yuborilmadi.';
    form.reset();
  } catch (error) {
    status.textContent = error instanceof Error
      ? error.message
      : 'Ulanishda xatolik yuz berdi. Qayta urinib ko‘ring.';
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'Ariza yuborish';
  }
});
