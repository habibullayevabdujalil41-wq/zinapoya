const crypto = require('node:crypto');

const SESSION_COOKIE = 'zinapoya_admin_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;

function getDatabaseConfig() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    const error = new Error('SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY sozlamalari kiritilmagan.');
    error.statusCode = 503;
    throw error;
  }
  return {
    supabaseUrl: SUPABASE_URL.replace(/\/+$/, ''),
    serviceKey: SUPABASE_SERVICE_ROLE_KEY,
  };
}

function getConfig() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, SESSION_SECRET, SITE_ORIGIN } = process.env;
  const missing = [];

  try {
    getDatabaseConfig();
  } catch {
    missing.push('SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY');
  }
  if (!ADMIN_EMAIL || ADMIN_EMAIL.length > 254) missing.push('ADMIN_EMAIL');
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 1024) {
    missing.push('ADMIN_PASSWORD (12-1024 belgi)');
  }
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) missing.push('SESSION_SECRET (kamida 32 belgi)');
  if (!SITE_ORIGIN) missing.push('SITE_ORIGIN');

  if (missing.length) {
    const error = new Error(`Server sozlamalari yetishmaydi: ${missing.join(', ')}`);
    error.statusCode = 503;
    throw error;
  }

  let origin;
  try {
    origin = new URL(SITE_ORIGIN).origin;
  } catch {
    const error = new Error('SITE_ORIGIN sozlamasi noto‘g‘ri.');
    error.statusCode = 503;
    throw error;
  }
  const parsedOrigin = new URL(origin);
  if (parsedOrigin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsedOrigin.hostname)) {
    const error = new Error('Ommaviy sayt uchun SITE_ORIGIN HTTPS manzil bo‘lishi kerak.');
    error.statusCode = 503;
    throw error;
  }

  return {
    ...getDatabaseConfig(),
    adminEmail: ADMIN_EMAIL.trim().toLowerCase(),
    adminPassword: ADMIN_PASSWORD,
    sessionSecret: SESSION_SECRET,
    origin,
    rpId: new URL(origin).hostname,
  };
}

async function supabase(config, path, options = {}) {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const detail = await response.text();
    console.error(`Supabase so‘rovi bajarilmadi (${response.status}): ${detail.slice(0, 500)}`);
    const error = new Error('Ma’lumotlar bazasi bilan aloqa xatosi.');
    error.statusCode = response.status >= 400 && response.status < 600 ? response.status : 503;
    throw error;
  }

  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function rpc(config, functionName, body) {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    console.error(`Supabase RPC bajarilmadi (${response.status}): ${detail.slice(0, 500)}`);
    const error = new Error('Ma’lumotlar bazasi bilan aloqa xatosi.');
    error.statusCode = 503;
    throw error;
  }

  return response.json();
}

function sendJson(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

function assertSameOrigin(req, config) {
  const requestOrigin = req.headers.origin;
  if (requestOrigin !== config.origin) {
    const error = new Error('So‘rov manbasi tasdiqlanmadi.');
    error.statusCode = 403;
    throw error;
  }
}

function issueSession(res, config) {
  const payload = Buffer.from(JSON.stringify({
    email: config.adminEmail,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
  const secure = config.origin.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${payload}.${signature}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`);
}

function clearSession(res, config) {
  const secure = config.origin.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

function hasSession(req, config) {
  const cookies = (req.headers.cookie || '').split(';');
  const item = cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));
  if (!item) return false;

  const value = item.slice(SESSION_COOKIE.length + 1);
  const [payload, signature] = value.split('.');
  if (!payload || !signature) return false;

  const expected = crypto.createHmac('sha256', config.sessionSecret).update(payload).digest();
  let received;
  try {
    received = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return session.email === config.adminEmail && Number.isInteger(session.exp) && session.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

function requireSession(req, config) {
  if (!hasSession(req, config)) {
    const error = new Error('Davom etish uchun administrator sifatida kiring.');
    error.statusCode = 401;
    throw error;
  }
}

function safeCompare(actual, expected) {
  const actualHash = crypto.createHash('sha256').update(String(actual)).digest();
  const expectedHash = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash) && String(actual) === String(expected);
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim().slice(0, 100);
}

function handleError(res, error) {
  if (error.statusCode) return sendJson(res, error.statusCode, { success: false, error: error.message });
  console.error('Administrator API xatosi:', error);
  return sendJson(res, 500, { success: false, error: 'Kutilmagan xatolik. Qaytadan urinib ko‘ring.' });
}

module.exports = {
  assertSameOrigin,
  clearSession,
  clientIp,
  getDatabaseConfig,
  getConfig,
  handleError,
  hasSession,
  issueSession,
  requireSession,
  rpc,
  safeCompare,
  sendJson,
  supabase,
};
