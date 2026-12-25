import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import type { AuthUser, UserRole } from '../shared/types.ts';

function loadOrCreateTokenSecret(): string {
  const fromEnv = (process.env.JWT_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  const existing = db.prepare("SELECT value FROM app_meta WHERE key = 'jwt_secret'").get() as
    | { value: string }
    | undefined;
  if (existing?.value) return existing.value;
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('jwt_secret', ?)").run(generated);
  return generated;
}

const TOKEN_SECRET = loadOrCreateTokenSecret();
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  salt: string;
  role: UserRole;
  created_at: string;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signToken(user: AuthUser): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    })
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');

  return `${header}.${payload}.${signature}`;
}

export function verifyToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');

  if (!timingSafeStringEqual(signature, expectedSig)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      name?: string;
      role?: UserRole;
      exp?: number;
    };
    if (!decoded.sub || !decoded.email || !decoded.name || !decoded.role) return null;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    if (decoded.role !== 'fan' && decoded.role !== 'admin') return null;

    // Verify user still exists in DB (or matches env admin)
    const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (decoded.role === 'admin' && envAdminEmail && decoded.email.toLowerCase() === envAdminEmail && decoded.sub === 'env-admin') {
      return {
        id: 'env-admin',
        email: decoded.email,
        name: decoded.name,
        role: 'admin',
      };
    }

    const row = db
      .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
      .get(decoded.sub) as { id: string; email: string; name: string; role: UserRole } | undefined;

    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
    };
  } catch {
    return null;
  }
}

export function isEnvAdminConfigured(): boolean {
  return Boolean((process.env.ADMIN_EMAIL || '').trim() && (process.env.ADMIN_PASSWORD || '').trim());
}

export function hasAnyAdminAccount(): boolean {
  if (isEnvAdminConfigured()) return true;
  const row = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get() as { count: number };
  return row.count > 0;
}

export function signupFan(params: { email: string; password: string; name: string }): { token: string; user: AuthUser } {
  const email = params.email.trim().toLowerCase();
  const name = params.name.trim();
  const password = params.password;

  if (!email || !email.includes('@') || email.length > 160) {
    throw new AuthError('Please provide a valid email address.', 400);
  }
  if (!name || name.length < 2 || name.length > 60) {
    throw new AuthError('Name must be between 2 and 60 characters.', 400);
  }
  if (!password || password.length < 6 || password.length > 128) {
    throw new AuthError('Password must be at least 6 characters long.', 400);
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    throw new AuthError('An account with this email already exists.', 409);
  }

  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (envAdminEmail && email === envAdminEmail) {
    throw new AuthError('This email is reserved for administration.', 409);
  }

  const id = crypto.randomUUID();
  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();

  // Public signup always assigns the 'fan' role on the server (M1)
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, email, name, hash, salt, 'fan', now);

  const user: AuthUser = { id, email, name, role: 'fan' };
  const token = signToken(user);
  return { token, user };
}

export function claimInitialAdmin(params: { email: string; password: string; name: string }): { token: string; user: AuthUser } {
  if (isEnvAdminConfigured()) {
    throw new AuthError('Admin account is configured via server environment variables.', 409);
  }
  if (hasAnyAdminAccount()) {
    throw new AuthError('An admin account has already been claimed.', 409);
  }

  const email = params.email.trim().toLowerCase();
  const name = params.name.trim() || 'Match Admin';
  const password = params.password;

  if (!email || !email.includes('@') || email.length > 160) {
    throw new AuthError('Please provide a valid admin email address.', 400);
  }
  if (!password || password.length < 8 || password.length > 128) {
    throw new AuthError('Admin password must be at least 8 characters long.', 400);
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    throw new AuthError('An account with this email already exists.', 409);
  }

  const id = crypto.randomUUID();
  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const check = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get() as { count: number };
    if (check.count > 0) {
      throw new AuthError('An admin account has already been claimed.', 409);
    }
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, email, name, hash, salt, 'admin', now);
  });
  tx();

  const user: AuthUser = { id, email, name, role: 'admin' };
  return { token: signToken(user), user };
}

export function loginUser(params: { email: string; password: string }): { token: string; user: AuthUser } {
  const email = (params.email || '').trim().toLowerCase();
  const password = params.password || '';

  if (!email || !password) {
    throw new AuthError('Email and password are required.', 400);
  }

  // Server environment admin credentials always take precedence when configured
  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const envAdminPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (envAdminEmail && envAdminPassword && email === envAdminEmail) {
    if (!timingSafeStringEqual(password, envAdminPassword)) {
      throw new AuthError('Invalid email or password.', 401);
    }
    const adminUser: AuthUser = {
      id: 'env-admin',
      email: envAdminEmail,
      name: 'Match Director',
      role: 'admin',
    };
    return { token: signToken(adminUser), user: adminUser };
  }

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!row || !verifyPassword(password, row.password_hash, row.salt)) {
    throw new AuthError('Invalid email or password.', 401);
  }

  const user: AuthUser = {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
  return { token: signToken(user), user };
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const user = verifyToken(token);
    if (user) {
      req.user = user;
    }
  }
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Provide Authorization: Bearer <token>.' });
    return;
  }
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Admin role required for this action.' });
      return;
    }
    next();
  });
}
