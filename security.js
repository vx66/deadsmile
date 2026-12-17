const crypto = require('node:crypto');
const { promisify } = require('node:util');
const session = require('express-session');
const MemoryStore = require('memorystore')(session);
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { slowDown } = require('express-slow-down');

const derive = (password, salt) => promisify(crypto.scrypt)(password, salt, 64, {
  N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024
});

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt)).toString('hex')}`;
}

function configureSecurity(app, production, port) {
  const { ADMIN_USERNAME: user, ADMIN_PASSWORD_HASH: hash = '', SESSION_SECRET: secret = '' } = process.env;
  const configured = user && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash);
  if (production && (!configured || secret.length < 32)) {
    throw new Error('Configure ADMIN_USERNAME, ADMIN_PASSWORD_HASH and SESSION_SECRET before deployment');
  }
  if (!configured) console.warn('Admin login disabled: configure credentials in environment');
  if (process.env.TRUSTED_PROXY) app.set('trust proxy', process.env.TRUSTED_PROXY);
  const origins = production ? ['https://deadsmile.org'] : [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  app.use(helmet({
    strictTransportSecurity: production ? { maxAge: 15552000, includeSubDomains: false } : false,
    contentSecurityPolicy: { reportOnly: true, directives: {
      'script-src': ["'self'", "'unsafe-eval'"],
      'img-src': ["'self'", 'data:', 'https:'], 'media-src': ["'self'", 'https:'],
      'frame-ancestors': ["'none'"], 'upgrade-insecure-requests': production ? [] : null
    } },
    frameguard: { action: 'deny' }
  }));
  app.use((req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && !origins.includes(req.get('origin'))) {
      return res.status(403).json({ error: 'Invalid origin' });
    }
    next();
  });
  const cookieName = production ? '__Host-deadsmile' : 'deadsmile.sid';
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, session({
    name: cookieName, secret: secret || crypto.randomBytes(48).toString('hex'),
    store: new MemoryStore({ checkPeriod: 600000 }), resave: false, saveUninitialized: false, rolling: true,
    cookie: { httpOnly: true, secure: production, sameSite: 'strict', maxAge: 3600000 }
  }));
  const limits = { windowMs: 900000, skipSuccessfulRequests: true };
  app.post('/api/login', rateLimit({ ...limits, limit: 5, legacyHeaders: false, standardHeaders: true,
    message: { error: 'Too many attempts. Try again later.' } }),
    slowDown({ ...limits, delayAfter: 1, delayMs: hits => (hits - 1) * 500 }), async (req, res, next) => {
      try {
        const { username, password } = req.body || {};
        const [salt, digest] = hash.split(':');
        if (!configured || typeof password !== 'string' || password.length > 1024 ||
            !crypto.timingSafeEqual(await derive(password, salt), Buffer.from(digest, 'hex')) || username !== user) {
          console.warn('Failed admin login', req.ip);
          return res.status(401).json({ error: 'Invalid credentials' });
        }
        req.session.regenerate(err => {
          if (err) return next(err);
          req.session.authenticated = true;
          req.session.username = user;
          res.json({ success: true, username: user });
        });
      } catch (err) { next(err); }
    });
  app.post('/api/logout', (req, res, next) => req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie(cookieName, { secure: production, sameSite: 'strict', httpOnly: true });
    res.json({ success: true });
  }));
}

module.exports = { configureSecurity, hashPassword };

async function customPassword() {
  if (!process.stdin.isTTY) throw new Error('Ejecuta este comando en una terminal interactiva.');
  const { createInterface } = require('node:readline/promises');
  const { Writable } = require('node:stream');
  const muted = new Writable({ write(chunk, encoding, done) { done(); } });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  rl.on('SIGINT', () => rl.close());
  try {
    process.stdout.write('Nueva contraseña (mínimo 15 caracteres, entrada oculta): ');
    const password = await rl.question('');
    if (Array.from(password.trim()).length < 15 || password.length > 1024) {
      throw new Error('Usa entre 15 y 1024 caracteres.');
    }
    process.stdout.write('\nRepite la contraseña: ');
    if (password !== await rl.question('')) throw new Error('Las contraseñas no coinciden.');
    return password;
  } finally {
    rl.close();
    process.stdout.write('\n');
  }
}

if (require.main === module && process.argv[2] === '--custom') {
  customPassword().then(hashPassword).then(hash => console.log('ADMIN_PASSWORD_HASH=' + hash))
    .catch(err => { console.error(err.message); process.exitCode = 1; });
} else if (require.main === module) {
  const password = crypto.randomBytes(24).toString('base64url');
  hashPassword(password).then(hash => {
    console.log('Password (save privately):', password);
    console.log('ADMIN_PASSWORD_HASH=' + hash);
    console.log('SESSION_SECRET=' + crypto.randomBytes(48).toString('hex'));
  });
}
