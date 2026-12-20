process.env.CBOR_NATIVE_ACCELERATION_DISABLED = 'true';

const {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} = require('@simplewebauthn/server');
const {
  assertSameOrigin,
  clearSession,
  clientIp,
  getConfig,
  handleError,
  hasSession,
  issueSession,
  requireSession,
  rpc,
  safeCompare,
  sendJson,
  supabase,
} = require('../lib/server');

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function normalizeEmail(value) {
  return typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : '';
}

function requireAdminEmail(value, config) {
  if (normalizeEmail(value) !== config.adminEmail) {
    const error = new Error('Email yoki parol noto‘g‘ri.');
    error.statusCode = 401;
    throw error;
  }
}

async function checkLoginRate(config, req, email) {
  const keys = [
    `ip:${clientIp(req)}`,
    `email:${email}`,
  ];

  for (const key of keys) {
    const allowed = await rpc(config, 'allow_login_attempt', {
      p_bucket_key: key,
      p_limit: 10,
      p_window_seconds: 900,
    });
    if (allowed !== true) {
      const error = new Error('Juda ko‘p urinish bo‘ldi. 15 daqiqadan so‘ng qayta urinib ko‘ring.');
      error.statusCode = 429;
      throw error;
    }
  }
}

async function storeChallenge(config, challenge, email, purpose) {
  await supabase(config, `auth_challenges?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  await supabase(config, 'auth_challenges', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      challenge,
      admin_email: email,
      purpose,
      expires_at: new Date(Date.now() + CHALLENGE_TTL_MS).toISOString(),
    }),
  });
}

async function consumeChallenge(config, challenge, email, purpose) {
  const rows = await rpc(config, 'consume_auth_challenge', {
    p_challenge: challenge,
    p_admin_email: email,
    p_purpose: purpose,
  });
  if (!Array.isArray(rows) || rows.length !== 1) {
    const error = new Error('Tasdiqlash vaqti tugadi. Qaytadan urinib ko‘ring.');
    error.statusCode = 400;
    throw error;
  }
}

async function getCredentials(config) {
  const email = encodeURIComponent(config.adminEmail);
  return supabase(
    config,
    `passkey_credentials?admin_email=eq.${email}&select=credential_id,admin_email,public_key,counter,transports,device_type,backed_up`,
  );
}

async function handleLogin(req, res, config) {
  assertSameOrigin(req, config);
  const body = req.body || {};
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' && body.password.length <= 1024 ? body.password : '';

  await checkLoginRate(config, req, email || 'empty');
  if (email !== config.adminEmail || !safeCompare(password, config.adminPassword)) {
    const error = new Error('Email yoki parol noto‘g‘ri.');
    error.statusCode = 401;
    throw error;
  }

  issueSession(res, config);
  return sendJson(res, 200, { success: true, email: config.adminEmail });
}

async function handleRegisterOptions(req, res, config) {
  assertSameOrigin(req, config);
  requireSession(req, config);

  const credentials = await getCredentials(config);
  const options = await generateRegistrationOptions({
    rpName: 'Zinapoya o‘quv markazi',
    rpID: config.rpId,
    userID: Buffer.from(config.adminEmail, 'utf8'),
    userName: config.adminEmail,
    userDisplayName: 'Zinapoya administratori',
    attestationType: 'none',
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      residentKey: 'required',
      userVerification: 'required',
    },
    excludeCredentials: credentials.map((credential) => ({
      id: credential.credential_id,
      transports: credential.transports,
    })),
  });

  await storeChallenge(config, options.challenge, config.adminEmail, 'register');
  return sendJson(res, 200, { success: true, options });
}

async function handleRegisterVerify(req, res, config) {
  assertSameOrigin(req, config);
  requireSession(req, config);

  const response = (req.body || {}).response;
  if (!response || typeof response.id !== 'string' || response.id.length > 1024
    || typeof response.response?.clientDataJSON !== 'string') {
    return sendJson(res, 400, { success: false, error: 'Qurilmadan noto‘g‘ri javob keldi.' });
  }

  let clientData;
  try {
    clientData = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8'));
  } catch {
    return sendJson(res, 400, { success: false, error: 'Passkey javobini o‘qib bo‘lmadi.' });
  }
  if (typeof clientData.challenge !== 'string') {
    return sendJson(res, 400, { success: false, error: 'Passkey challenge topilmadi.' });
  }
  await consumeChallenge(config, clientData.challenge, config.adminEmail, 'register');

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: clientData.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpId,
      requireUserVerification: true,
    });
  } catch {
    return sendJson(res, 400, { success: false, error: 'Passkey tasdiqlanmadi. Qaytadan urinib ko‘ring.' });
  }

  if (!verification.verified || !verification.registrationInfo) {
    return sendJson(res, 400, { success: false, error: 'Qurilma passkey’ni tasdiqlamadi.' });
  }

  const credential = verification.registrationInfo.credential;
  if (!credential || typeof credential.id !== 'string' || !credential.publicKey?.length) {
    return sendJson(res, 400, { success: false, error: 'Passkey kaliti o‘qilmadi. Qaytadan urinib ko‘ring.' });
  }
  try {
    await supabase(config, 'passkey_credentials', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        credential_id: credential.id,
        admin_email: config.adminEmail,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: response.response.transports || [],
        device_type: verification.registrationInfo.credentialDeviceType,
        backed_up: verification.registrationInfo.credentialBackedUp,
      }),
    });
  } catch (error) {
    if (error.statusCode === 409) {
      return sendJson(res, 409, { success: false, error: 'Bu passkey allaqachon ushbu hisobga qo‘shilgan.' });
    }
    if (error.statusCode) throw error;
    return sendJson(res, 503, { success: false, error: 'Passkey saqlanmadi. Ma’lumotlar bazasi sozlamalarini tekshirib, qayta urinib ko‘ring.' });
  }

  return sendJson(res, 200, { success: true });
}

async function handlePasskeyLoginOptions(req, res, config) {
  assertSameOrigin(req, config);
  const email = normalizeEmail((req.body || {}).email);
  requireAdminEmail(email, config);

  const credentials = await getCredentials(config);
  if (!credentials.length) {
    const error = new Error('Passkey hali sozlanmagan. Avval email va parol bilan kiring.');
    error.statusCode = 404;
    throw error;
  }

  await checkLoginRate(config, req, email);
  const options = await generateAuthenticationOptions({
    rpID: config.rpId,
    allowCredentials: credentials.map((credential) => ({
      id: credential.credential_id,
      transports: credential.transports,
    })),
    userVerification: 'required',
  });

  await storeChallenge(config, options.challenge, email, 'login');
  return sendJson(res, 200, { success: true, options });
}

async function handlePasskeyLoginVerify(req, res, config) {
  assertSameOrigin(req, config);
  const body = req.body || {};
  const email = normalizeEmail(body.email);
  requireAdminEmail(email, config);
  await checkLoginRate(config, req, email);

  const response = body.response;
  if (!response || typeof response.id !== 'string' || response.id.length > 1024
    || typeof response.response?.clientDataJSON !== 'string') {
    return sendJson(res, 400, { success: false, error: 'Qurilmadan noto‘g‘ri javob keldi.' });
  }

  let clientData;
  try {
    clientData = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8'));
  } catch {
    return sendJson(res, 400, { success: false, error: 'Passkey javobini o‘qib bo‘lmadi.' });
  }
  if (typeof clientData.challenge !== 'string') {
    return sendJson(res, 400, { success: false, error: 'Passkey challenge topilmadi.' });
  }
  await consumeChallenge(config, clientData.challenge, email, 'login');

  const credentials = await getCredentials(config);
  const storedCredential = credentials.find((credential) => credential.credential_id === response.id);
  if (!storedCredential) {
    return sendJson(res, 401, { success: false, error: 'Passkey topilmadi. Email yoki parol bilan kiring.' });
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: clientData.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpId,
      credential: {
        id: storedCredential.credential_id,
        publicKey: Buffer.from(storedCredential.public_key, 'base64url'),
        counter: Number(storedCredential.counter),
        transports: storedCredential.transports,
      },
      requireUserVerification: true,
    });
  } catch {
    return sendJson(res, 401, { success: false, error: 'Face ID yoki passkey tasdiqlanmadi. Parol bilan kirib ko‘ring.' });
  }

  if (!verification.verified) {
    return sendJson(res, 401, { success: false, error: 'Face ID yoki passkey tasdiqlanmadi. Parol bilan kirib ko‘ring.' });
  }

  await supabase(config, `passkey_credentials?credential_id=eq.${encodeURIComponent(storedCredential.credential_id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ counter: verification.authenticationInfo.newCounter }),
  });

  issueSession(res, config);
  return sendJson(res, 200, { success: true, email });
}

async function route(req, res, config) {
  const action = req.method === 'GET' ? req.query.action : req.body?.action;

  if (req.method === 'POST' && action === 'login') return handleLogin(req, res, config);

  if (req.method === 'POST' && action === 'passkey-login-options') {
    return handlePasskeyLoginOptions(req, res, config);
  }
  if (req.method === 'POST' && action === 'passkey-login-verify') {
    return handlePasskeyLoginVerify(req, res, config);
  }

  if (req.method === 'POST' && action === 'logout') {
    assertSameOrigin(req, config);
    clearSession(res, config);
    return sendJson(res, 200, { success: true });
  }

  if (req.method === 'GET' && action === 'me') {
    if (!hasSession(req, config)) return sendJson(res, 401, { success: false, error: 'Tizimga kiring.' });
    return sendJson(res, 200, { success: true, email: config.adminEmail });
  }

  if (req.method === 'POST' && action === 'register-options') {
    return handleRegisterOptions(req, res, config);
  }
  if (req.method === 'POST' && action === 'register-verify') {
    return handleRegisterVerify(req, res, config);
  }

  if (req.method === 'GET' && action === 'applications') {
    requireSession(req, config);
    const applications = await supabase(
      config,
      'applications?select=id,name,phone,course,status,created_at&order=created_at.desc&limit=200',
    );
    return sendJson(res, 200, { success: true, applications });
  }

  if (req.method === 'POST' && action === 'update-application') {
    assertSameOrigin(req, config);
    requireSession(req, config);
    const { id, status } = req.body || {};
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return sendJson(res, 400, { success: false, error: 'Ariza raqami noto‘g‘ri.' });
    }
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return sendJson(res, 400, { success: false, error: 'Tanlangan holat noto‘g‘ri.' });
    }
    const updated = await supabase(config, `applications?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
    });
    if (!Array.isArray(updated) || updated.length !== 1) {
      return sendJson(res, 404, { success: false, error: 'Ariza topilmadi.' });
    }
    return sendJson(res, 200, { success: true, application: updated[0] });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { success: false, error: 'Bu so‘rov turi qo‘llab-quvvatlanmaydi.' });
  }

  return sendJson(res, 404, { success: false, error: 'So‘ralgan amal topilmadi.' });
}

module.exports = async function handler(req, res) {
  try {
    const config = getConfig();
    return await route(req, res, config);
  } catch (error) {
    return handleError(res, error);
  }
};
