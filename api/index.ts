import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { nanoid } from 'nanoid';
import swaggerUi from 'swagger-ui-express';
import swaggerJsdoc from 'swagger-jsdoc';
import { pool } from './db.js';

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret-in-prod';

// --- RATE LIMITING (2 req/sec per entity & 5 links/hr per IP) ---
const burstMap = new Map<string, number[]>();
const hourlyCreateMap = new Map<string, number[]>();

const getClientIp = (req: Request): string =>
  (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';

const burstLimiter = (req: Request, res: Response, next: NextFunction) => {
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
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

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
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const shortened_url = `${baseUrl}/${slug}`;
    const payload = {
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || 'unknown',
    };

    // 3. Guest = DB default expiration (1 yr); User = NULL expiration
    if (req.user) {
      const result = await pool.query(
        `INSERT INTO url_urls (id, original_url, shortened_url, custom_url_handle, expiration_date, created_by, created_by_payload)
         VALUES ($1, $2, $3, $4, NULL, $5, $6) RETURNING *`,
        [id, original_url, shortened_url, cleanHandle, req.user.id, JSON.stringify(payload)]
      );
      return res.status(201).json(result.rows[0]);
    } else {
      const result = await pool.query(
        `INSERT INTO url_urls (id, original_url, shortened_url, custom_url_handle, created_by, created_by_payload)
         VALUES ($1, $2, $3, $4, NULL, $5) RETURNING *`,
        [id, original_url, shortened_url, cleanHandle, JSON.stringify(payload)]
      );
      return res.status(201).json(result.rows[0]);
    }
} catch (err: any) {
    console.error('SHORTEN ERROR:', err);
    res.status(500).json({ error: err.message || 'Server error creating URL.' });
  }
});

/**
 * @openapi
 * /api/auth/register:
 *   post:
 *     summary: Register a new user
 */
app.post('/api/auth/register', async (req: Request, res: Response) => {
  try {
    const { username, email, password, fingerprint } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'All fields required.' });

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
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const shortened_url = `${baseUrl}/${cleanHandle || id}`;

    const ownerFilter = req.user.role === 'admin' ? '' : 'AND created_by = $5';
    const params = [original_url, cleanHandle, shortened_url, id];
    if (req.user.role !== 'admin') params.push(req.user.id);

    const result = await pool.query(
      `UPDATE url_urls SET original_url = $1, custom_url_handle = $2, shortened_url = $3
       WHERE id = $4 AND deleted_at IS NULL ${ownerFilter} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'URL not found or forbidden.' });
    res.json(result.rows[0]);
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

// --- REDIRECT HANDLER ---
app.get(['/:slug', '/api/index.ts'], async (req: Request, res: Response) => {
  const slug = (req.params.slug || (req.query.slug as string))?.trim().toLowerCase();
  if (!slug || slug === 'api') return res.status(404).send('Not found');

  try {
    const result = await pool.query(
      `SELECT original_url FROM url_urls
       WHERE (id = $1 OR custom_url_handle = $1)
         AND deleted_at IS NULL
         AND (expiration_date IS NULL OR expiration_date > NOW())
       LIMIT 1`,
      [slug]
    );
    if (result.rows.length === 0) {
      return res.status(404).send('Short URL expired or does not exist.');
    }
    return res.redirect(302, result.rows[0].original_url);
  } catch {
    return res.status(500).send('Redirect error.');
  }
});

export default app;