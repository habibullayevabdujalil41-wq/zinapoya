const loginView = document.getElementById('login-view');
const dashboard = document.getElementById('dashboard');
const loginForm = document.getElementById('login-form');
const loginMessage = document.getElementById('login-message');
const dashboardMessage = document.getElementById('dashboard-message');
const applicationList = document.getElementById('application-list');
const passkeyLoginButton = document.getElementById('passkey-login');
const addPasskeyButton = document.getElementById('add-passkey');

function showMessage(element, message, kind) {
  element.textContent = message;
  element.dataset.kind = kind || '';
}

function readableWebAuthnError(error, fallback) {
  if (error && error.name === 'NotAllowedError') {
    return 'Tasdiqlash bekor qilindi yoki vaqti tugadi. Qaytadan urinib ko‘ring yoki parol bilan kiring.';
  }
  if (error && error.name === 'SecurityError') {
    return 'Sayt manzili yoki xavfsiz ulanishni tekshirib, HTTPS orqali qayta urinib ko‘ring.';
  }
  if (error && error.name === 'NotSupportedError') {
    return 'Bu qurilma yoki brauzer passkey’ni qo‘llamaydi. Parol bilan kirishingiz mumkin.';
  }
  return error instanceof Error ? error.message : fallback;
}

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function encodeBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function preparePublicKey(options) {
  const publicKey = { ...options, challenge: decodeBase64Url(options.challenge) };
  if (options.user) publicKey.user = { ...options.user, id: decodeBase64Url(options.user.id) };
  for (const key of ['allowCredentials', 'excludeCredentials']) {
    if (options[key]) {
      publicKey[key] = options[key].map((credential) => ({
        ...credential,
        id: decodeBase64Url(credential.id),
      }));
    }
  }
  return publicKey;
}

function serializeCredential(credential) {
  const response = credential.response;
  const result = {
    id: credential.id,
    rawId: encodeBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: encodeBase64Url(response.clientDataJSON),
    },
  };

  if ('attestationObject' in response) {
    result.response.attestationObject = encodeBase64Url(response.attestationObject);
    result.response.transports = response.getTransports ? response.getTransports() : [];
  }
  if ('authenticatorData' in response) {
    result.response.authenticatorData = encodeBase64Url(response.authenticatorData);
  }
  if ('signature' in response) result.response.signature = encodeBase64Url(response.signature);
  if ('userHandle' in response && response.userHandle) {
    result.response.userHandle = encodeBase64Url(response.userHandle);
  }
  return result;
}

async function api(action, options = {}) {
  const method = options.method || 'GET';
  const response = await fetch(`/api/admin?action=${encodeURIComponent(action)}`, {
    method,
    credentials: 'same-origin',
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: method === 'POST' ? JSON.stringify({ action, ...(options.body || {}) }) : undefined,
  });

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('Serverdan javob olib bo‘lmadi. Keyinroq urinib ko‘ring.');
  }
  if (!response.ok || result.success !== true) {
    throw new Error(result.error || 'So‘rov bajarilmadi.');
  }
  return result;
}

function showDashboard(email) {
  loginView.hidden = true;
  dashboard.hidden = false;
  document.getElementById('signed-in-email').textContent = email;
  loadApplications();
}

function showLogin() {
  dashboard.hidden = true;
  loginView.hidden = false;
}

const statusLabels = {
  pending: 'Kutilmoqda',
  approved: 'Tasdiqlandi',
  rejected: 'Rad etildi',
};

function renderApplications(applications) {
  applicationList.replaceChildren();
  if (!applications.length) {
    const empty = document.createElement('p');
    empty.className = 'application-empty';
    empty.textContent = 'Hozircha ariza yo‘q.';
    applicationList.append(empty);
    return;
  }

  for (const application of applications) {
    const card = document.createElement('article');
    card.className = 'application-item';

    const name = document.createElement('h3');
    name.textContent = application.name;
    const details = document.createElement('p');
    details.textContent = `Telefon: ${application.phone}`;
    const course = document.createElement('p');
    course.textContent = `Kurs: ${application.course}`;
    const date = document.createElement('p');
    date.textContent = `Yuborilgan: ${new Date(application.created_at).toLocaleString('uz-UZ')}`;
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = statusLabels[application.status] || application.status;

    card.append(name, details, course, date, status);
    if (application.status !== 'approved') {
      card.append(createStatusButton(application.id, 'approved', 'Tasdiqlash'));
    }
    if (application.status !== 'rejected') {
      card.append(createStatusButton(application.id, 'rejected', 'Rad etish'));
    }
    if (application.status !== 'pending') {
      card.append(createStatusButton(application.id, 'pending', 'Kutilmoqda holatiga qaytarish'));
    }
    applicationList.append(card);
  }
}

function createStatusButton(id, status, label) {
  const button = document.createElement('button');
  button.className = 'btn application-action';
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', async () => {
    const question = status === 'approved' ? 'Ushbu arizani tasdiqlaysizmi?' : 'Ushbu arizani rad etasizmi?';
    if (status !== 'pending' && !window.confirm(question)) return;
    button.disabled = true;
    showMessage(dashboardMessage, 'Ariza holati saqlanmoqda...');
    try {
      await api('update-application', { method: 'POST', body: { id, status } });
      showMessage(dashboardMessage, 'Ariza holati yangilandi.', 'success');
      await loadApplications();
    } catch (error) {
      showMessage(dashboardMessage, error.message, 'error');
      button.disabled = false;
    }
  });
  return button;
}

async function loadApplications() {
  applicationList.setAttribute('aria-busy', 'true');
  try {
    const result = await api('applications');
    renderApplications(result.applications);
  } catch (error) {
    showMessage(dashboardMessage, error.message, 'error');
  } finally {
    applicationList.removeAttribute('aria-busy');
  }
}

async function checkPlatformAuthenticator() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) {
    passkeyLoginButton.disabled = true;
    addPasskeyButton.disabled = true;
    showMessage(loginMessage, 'Face ID / passkey uchun sayt HTTPS’da ochilishi kerak. Parol bilan kirishingiz mumkin.');
    return false;
  }

  try {
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    passkeyLoginButton.disabled = !available;
    addPasskeyButton.disabled = !available;
    if (!available) {
      showMessage(loginMessage, 'Bu qurilmada Windows Hello, Touch ID yoki biometrik passkey aniqlanmadi. Parol bilan kiring.');
    }
    return available;
  } catch {
    passkeyLoginButton.disabled = true;
    addPasskeyButton.disabled = true;
    showMessage(loginMessage, 'Biometrik kirishni tekshirib bo‘lmadi. Parol bilan kirishingiz mumkin.');
    return false;
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  const formData = new FormData(loginForm);
  button.disabled = true;
  showMessage(loginMessage, 'Tekshirilmoqda...');
  try {
    const result = await api('login', {
      method: 'POST',
      body: {
        email: formData.get('email'),
        password: formData.get('password'),
      },
    });
    loginForm.reset();
    showDashboard(result.email);
  } catch (error) {
    showMessage(loginMessage, error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

passkeyLoginButton.addEventListener('click', async () => {
  const email = document.getElementById('admin-email').value.trim();
  if (!email) {
    showMessage(loginMessage, 'Avval emailingizni kiriting.', 'error');
    document.getElementById('admin-email').focus();
    return;
  }

  passkeyLoginButton.disabled = true;
  showMessage(loginMessage, 'Qurilmangizda tasdiqlang...');
  try {
    const { options } = await api('passkey-login-options', {
      method: 'POST',
      body: { email },
    });
    const credential = await navigator.credentials.get({ publicKey: preparePublicKey(options) });
    if (!credential) throw new Error('Qurilmada tasdiqlash bekor qilindi.');
    const result = await api('passkey-login-verify', {
      method: 'POST',
      body: { email, response: serializeCredential(credential) },
    });
    showDashboard(result.email);
  } catch (error) {
    showMessage(loginMessage, readableWebAuthnError(error, 'Biometrik kirish amalga oshmadi. Parol bilan urinib ko‘ring.'), 'error');
  } finally {
    passkeyLoginButton.disabled = false;
  }
});

addPasskeyButton.addEventListener('click', async () => {
  addPasskeyButton.disabled = true;
  showMessage(dashboardMessage, 'Qurilma passkey sozlamasini ochmoqda...');
  try {
    const { options } = await api('register-options', { method: 'POST' });
    const credential = await navigator.credentials.create({ publicKey: preparePublicKey(options) });
    if (!credential) throw new Error('Passkey yaratish bekor qilindi.');
    await api('register-verify', {
      method: 'POST',
      body: { response: serializeCredential(credential) },
    });
    showMessage(dashboardMessage, 'Passkey qo‘shildi. Keyingi safar Face ID / Windows Hello bilan kirishingiz mumkin.', 'success');
  } catch (error) {
    showMessage(dashboardMessage, readableWebAuthnError(error, 'Passkey qo‘shilmadi. Parol bilan kirishda davom etishingiz mumkin.'), 'error');
  } finally {
    addPasskeyButton.disabled = false;
  }
});

document.getElementById('refresh-applications').addEventListener('click', loadApplications);

document.getElementById('logout').addEventListener('click', async () => {
  try {
    await api('logout', { method: 'POST' });
    showLogin();
    showMessage(loginMessage, 'Tizimdan chiqdingiz.', 'success');
  } catch (error) {
    showMessage(dashboardMessage, error.message, 'error');
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  await checkPlatformAuthenticator();
  try {
    const result = await api('me');
    showDashboard(result.email);
  } catch {
    showLogin();
  }
});
