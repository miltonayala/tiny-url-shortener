import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { nanoid } from 'nanoid';
import swaggerJsdoc from 'swagger-jsdoc';
import { pool } from './db.js';

const app = express();
app.set('trust proxy', 1); // Vercel terminates TLS, so req.protocol should read the forwarded https
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret-in-prod';

// --- RATE LIMITING (2 req/sec per entity & 5 links/hr per IP) ---
const burstMap = new Map<string, number[]>();
const hourlyCreateMap = new Map<string, number[]>();

const getClientIp = (req: Request): string =>
  (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';

// Short links always use the configured public domain; the Host header is client-controlled.
// A bare domain (no scheme) would be saved as a relative link, so add https:// when it's missing.
const getBaseUrl = (req: Request): string => {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return /^https?:\/\//i.test(configured) ? configured : `https://${configured}`;
  return `${req.protocol}://${req.get('host')}`;
};

const burstLimiter = (req: Request, res: Response, next: NextFunction) => {
  // Swagger UI loads many assets in parallel; don't rate-limit the docs.
  if (req.path.startsWith('/api/docs')) return next();
  const ip = getClientIp(req);
  const now = Date.now();
  const timestamps = (burstMap.get(ip) || []).filter((t) => now - t < 1000);
  if (timestamps.length >= 2) {
    return res.status(429).json({ error: 'Rate limit exceeded: Max 2 requests per second.' });
  }
  timestamps.push(now);
  burstMap.set(ip, timestamps);
  next();
};

const hourlyCreationLimiter = (req: Request, res: Response, next: NextFunction) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;
  const timestamps = (hourlyCreateMap.get(ip) || []).filter((t) => now - t < oneHour);
  if (timestamps.length >= 5) {
    return res.status(429).json({ error: 'Hourly limit reached: Max 5 links per hour per IP.' });
  }
  timestamps.push(now);
  hourlyCreateMap.set(ip, timestamps);
  next();
};

app.use(burstLimiter);

// --- SWAGGER SETUP ---
const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: { title: 'Tiny URL Shortener API', version: '1.0.0' },
  },
  apis: ['./api/index.ts'],
});
// Swagger UI is loaded from the CDN; the API only serves the spec.
// Plain routes (instead of swagger-ui-express) avoid Vercel missing the static files.
const SWAGGER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TinyLink API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.36.0/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.36.0/swagger-ui-bundle.js"></script>
  <script>
    window.onload = () => SwaggerUIBundle({ url: '/api/docs/spec.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`;
app.get('/api/docs/spec.json', (_req: Request, res: Response) => res.json(swaggerSpec));
app.get(['/api/docs', '/api/docs/'], (_req: Request, res: Response) => res.type('html').send(SWAGGER_HTML));

// --- AUTH MIDDLEWARE (Optional for shorten, required for dashboard) ---
interface AuthRequest extends Request {
  user?: { id: string; role: string; username: string };
}

const parseAuth = (req: AuthRequest, _res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    try {
      req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET) as any;
    } catch {
      // Invalid token treated as guest
    }
  }
  next();
};

// --- EMAIL VERIFICATION HELPERS ---
// Stateless: codes and tokens are signed with JWT_SECRET, so no DB table is needed.
const sendEmail = async (to: string, subject: string, markdown: string) => {
  const url = process.env.EMAIL_API_URL;
  const apiKey = process.env.EMAIL_API_KEY;
  if (!url || !apiKey) throw new Error('Email service is not configured.');

  // Same shape as the working curl: the key travels in the JSON body.
  // Apps Script answers the POST with a 302 to a GET endpoint, which returns 200.
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, to, subject, markdown }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error(`EMAIL API ${res.status}:`, detail);
    throw new Error(`Email API responded with ${res.status}`);
  }
};

const hashCode = (email: string, code: string) =>
  crypto.createHmac('sha256', JWT_SECRET).update(`${email}:${code}`).digest('hex');

const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// --- ENDPOINTS ---

/**
 * @openapi
 * /api/shorten:
 *   post:
 *     summary: Create a shortened URL (Guest or Authenticated)
 */
app.post('/api/shorten', parseAuth, hourlyCreationLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { original_url, custom_url_handle } = req.body;
    if (!original_url || !/^https?:\/\//i.test(original_url)) {
      return res.status(400).json({ error: 'Valid HTTP/HTTPS URL required.' });
    }

    // 1. Check banned websites
    const domain = new URL(original_url).hostname.toLowerCase();
    const bannedCheck = await pool.query(
      'SELECT id FROM bws_banned_websites WHERE deleted_at IS NULL AND $1 ILIKE \'%\' || url || \'%\' LIMIT 1',
      [domain]
    );
    if (bannedCheck.rows.length > 0) {
      return res.status(403).json({ error: 'This domain is banned.' });
    }

    // 2. Sanitize custom handle (prevent unsafe SQL/URL characters)
    let cleanHandle: string | null = null;
    if (custom_url_handle && custom_url_handle.trim() !== '') {
      cleanHandle = custom_url_handle.trim().toLowerCase();
      if (!/^[a-z0-9-]{3,30}$/.test(cleanHandle)) {
        return res.status(400).json({ error: 'Custom handle must be 3-30 alphanumeric characters or hyphens.' });
      }
      const exists = await pool.query(
        'SELECT id FROM url_urls WHERE (id = $1 OR custom_url_handle = $1) AND deleted_at IS NULL',
        [cleanHandle]
      );
      if (exists.rows.length > 0) {
        return res.status(409).json({ error: 'Custom handle already in use.' });
      }
    }

    const id = nanoid(7);
    const slug = cleanHandle || id;
    const baseUrl = getBaseUrl(req);
    const shortened_url = `${baseUrl}/${slug}`;
    const payload = {
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || 'unknown',
    };

    // 3. Guest = DB default expiration (1 yr); User = NULL expiration
    if (req.user) {
      const result = await pool.query(
        `INSERT INTO url_urls (id, original_url, custom_url_handle, expiration_date, created_by, created_by_payload)
         VALUES ($1, $2, $3, NULL, $4, $5) RETURNING *`,
        [id, original_url, cleanHandle, req.user.id, JSON.stringify(payload)]
      );
      return res.status(201).json({ ...result.rows[0], shortened_url });
    } else {
      const result = await pool.query(
        `INSERT INTO url_urls (id, original_url, custom_url_handle, created_by, created_by_payload)
         VALUES ($1, $2, $3, NULL, $4) RETURNING *`,
        [id, original_url, cleanHandle, JSON.stringify(payload)]
      );
      return res.status(201).json({ ...result.rows[0], shortened_url });
    }
} catch (err: any) {
    console.error('SHORTEN ERROR:', err);
    res.status(500).json({ error: err.message || 'Server error creating URL.' });
  }
});

/**
 * @openapi
 * /api/auth/send-code:
 *   post:
 *     summary: Email a 6-digit verification code before sign-up
 */
app.post('/api/auth/send-code', async (req: Request, res: Response) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Valid email required.' });

    const taken = await pool.query('SELECT id FROM usr_users WHERE email = $1 LIMIT 1', [email]);
    if (taken.rows.length > 0) return res.status(409).json({ error: 'Username or email already exists.' });

    const code = String(crypto.randomInt(100000, 1000000));
    const verificationToken = jwt.sign({ email, codeHash: hashCode(email, code), purpose: 'email-verify' }, JWT_SECRET, {
      expiresIn: '10m',
    });
    await sendEmail(
      email,
      'Your TinyLink verification code',
      `Your verification code is **${code}**.\n\nIt expires in 10 minutes. If you did not request it, you can ignore this email.`
    );
    res.json({ verificationToken });
  } catch (err: any) {
    console.error('SEND CODE ERROR:', err);
    res.status(500).json({ error: 'Could not send verification email.' });
  }
});

/**
 * @openapi
 * /api/auth/verify-code:
 *   post:
 *     summary: Check the verification code and return a short-lived email token
 */
app.post('/api/auth/verify-code', async (req: Request, res: Response) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const verificationToken = String(req.body.verificationToken || '');

    const payload = jwt.verify(verificationToken, JWT_SECRET) as any;
    const valid =
      payload.purpose === 'email-verify' &&
      payload.email === email &&
      payload.codeHash === hashCode(email, code);
    if (!valid) return res.status(400).json({ error: 'Invalid or expired code.' });

    const emailToken = jwt.sign({ email, purpose: 'email-verified' }, JWT_SECRET, { expiresIn: '30m' });
    res.json({ emailToken });
  } catch {
    res.status(400).json({ error: 'Invalid or expired code.' });
  }
});

/**
 * @openapi
 * /api/auth/register:
 *   post:
 *     summary: Register a new user (requires a verified email token)
 */
app.post('/api/auth/register', async (req: Request, res: Response) => {
  try {
    const { username, email, password, fingerprint, emailToken } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'All fields required.' });

    const normalizedEmail = String(email).trim().toLowerCase();
    try {
      const verified = jwt.verify(String(emailToken || ''), JWT_SECRET) as any;
      if (verified.purpose !== 'email-verified' || verified.email !== normalizedEmail) throw new Error();
    } catch {
      return res.status(403).json({ error: 'Please verify your email first.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO usr_users (username, email, password, fingerprint)
       VALUES ($1, $2, $3, $4) RETURNING id, username, email`,
      [username.trim(), email.trim().toLowerCase(), hash, JSON.stringify(fingerprint || {})]
    );
    const user = result.rows[0];
    const token = jwt.sign({ id: user.id, username: user.username, role: 'user' }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { ...user, role: 'user' } });
  } catch (err: any) {
    if (err.code === '23505') return res.status(409).json({ error: 'Username or email already exists.' });
    res.status(500).json({ error: 'Registration failed.' });
  }
});

/**
 * @openapi
 * /api/auth/login:
 *   post:
 *     summary: Login with username or email
 */
app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const { identifier, password } = req.body; // identifier = username OR email
    const result = await pool.query(
      `SELECT u.id, u.username, u.email, u.password, r.role_name as role
       FROM usr_users u JOIN rol_roles r ON u.role_id = r.id
       WHERE u.username = $1 OR u.email = $2 LIMIT 1`,
      [identifier.trim(), identifier.trim().toLowerCase()]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, username: user.username, email: user.email, role: user.role } });
  } catch {
    res.status(500).json({ error: 'Login failed.' });
  }
});

/**
 * @openapi
 * /api/urls:
 *   get:
 *     summary: Fetch user URLs (or all URLs if admin)
 */
app.get('/api/urls', parseAuth, async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const query =
      req.user.role === 'admin'
        ? 'SELECT * FROM url_urls WHERE deleted_at IS NULL ORDER BY created_at DESC'
        : 'SELECT * FROM url_urls WHERE created_by = $1 AND deleted_at IS NULL ORDER BY created_at DESC';
    const params = req.user.role === 'admin' ? [] : [req.user.id];
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: 'Failed to load URLs.' });
  }
});

/**
 * @openapi
 * /api/urls/{id}:
 *   patch:
 *     summary: Edit original URL or custom handle
 */
app.patch('/api/urls/:id', parseAuth, async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;
  const { original_url, custom_url_handle } = req.body;

  try {
    const cleanHandle = custom_url_handle?.trim().toLowerCase() || null;
    if (cleanHandle && !/^[a-z0-9-]{3,30}$/.test(cleanHandle)) {
      return res.status(400).json({ error: 'Invalid custom handle format.' });
    }
    const baseUrl = getBaseUrl(req);
    const shortened_url = `${baseUrl}/${cleanHandle || id}`;

    const ownerFilter = req.user.role === 'admin' ? '' : 'AND created_by = $4';
    const params = [original_url, cleanHandle, id];
    if (req.user.role !== 'admin') params.push(req.user.id);

    const result = await pool.query(
      `UPDATE url_urls SET original_url = $1, custom_url_handle = $2
       WHERE id = $3 AND deleted_at IS NULL ${ownerFilter} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'URL not found or forbidden.' });
    res.json({ ...result.rows[0], shortened_url });
  } catch {
    res.status(500).json({ error: 'Update failed.' });
  }
});

/**
 * @openapi
 * /api/urls/{id}:
 *   delete:
 *     summary: Soft-delete a URL
 */
app.delete('/api/urls/:id', parseAuth, async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;
  try {
    const ownerFilter = req.user.role === 'admin' ? '' : 'AND created_by = $2';
    const params = req.user.role === 'admin' ? [req.user.id, id] : [req.user.id, req.user.id, id];
    const query =
      req.user.role === 'admin'
        ? 'UPDATE url_urls SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2 RETURNING id'
        : 'UPDATE url_urls SET deleted_at = NOW(), deleted_by = $1 WHERE created_by = $2 AND id = $3 RETURNING id';

    const result = await pool.query(query, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'URL not found.' });
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Delete failed.' });
  }
});

// --- SLUG LOOKUP (shared by JSON and redirect endpoints) ---
// Generated IDs (nanoid) are case-sensitive, so they are matched exactly.
// Custom handles are stored lowercase, so they are matched lowercased.
const findOriginalUrl = async (raw: string): Promise<string | null> => {
  const result = await pool.query(
    `SELECT original_url FROM url_urls
     WHERE (id = $1 OR custom_url_handle = $2)
       AND deleted_at IS NULL
       AND (expiration_date IS NULL OR expiration_date > NOW())
     LIMIT 1`,
    [raw, raw.toLowerCase()]
  );
  return result.rows[0]?.original_url ?? null;
};

/**
 * @openapi
 * /api/{slug}:
 *   get:
 *     summary: Get the original URL for a short slug as JSON
 */
app.get('/api/:slug', async (req: Request, res: Response, next: NextFunction) => {
  // Vercel rewrites /api/index.ts requests through here; leave those to the redirect handler.
  if (req.params.slug === 'index.ts') return next();

  const raw = String(req.params.slug).trim();
  try {
    const originalUrl = await findOriginalUrl(raw);
    if (!originalUrl) return res.status(404).json({ error: 'Short URL expired or does not exist.' });
    return res.json({ original_url: originalUrl });
  } catch {
    return res.status(500).json({ error: 'Lookup failed.' });
  }
});

// --- REDIRECT HANDLER ---
app.get(['/:slug', '/api/index.ts'], async (req: Request, res: Response) => {
  const raw = String(req.params.slug || (req.query.slug as string) || '').trim();
  if (!raw || raw.toLowerCase() === 'api') return res.status(404).send('Not found');

  try {
    const originalUrl = await findOriginalUrl(raw);
    if (!originalUrl) return res.redirect(302, '/');
    return res.redirect(302, originalUrl);
  } catch {
    return res.redirect(302, '/');
  }
});

export default app;