import { randomBytes, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Db } from './db.js';
import { HttpError } from './errors.js';

export type Role = 'fan' | 'admin';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

const KEY_LENGTH = 32;
const COST: ScryptOptions = { N: 16384, r: 8, p: 1 };

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, COST, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** Stored as "salt:hash". A new random salt means equal passwords get different hashes. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = '', hash = ''] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Checked when the email is unknown, so response time does not reveal who has an account.
const dummyHash = hashPassword(randomUUID());

export class Auth {
  constructor(
    private readonly db: Db,
    private readonly secret: string,
  ) {}

  private session(user: User) {
    const { id, email, name, role } = user;
    const token = jwt.sign({}, this.secret, { subject: id, expiresIn: '7d', algorithm: 'HS256' });
    return { token, user: { id, email, name, role } };
  }

  /** Everyone who signs up is a fan. Admins come only from the server's settings. */
  async signup(input: { email: string; password: string; name: string }) {
    const [user] = await this.db.query<User>(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [randomUUID(), input.email, input.name, await hashPassword(input.password)],
    );
    if (!user) throw new HttpError(409, 'email_taken', 'An account with this email already exists');
    return this.session(user);
  }

  async login(input: { email: string; password: string }) {
    const [user] = await this.db.query<User & { password_hash: string }>(
      'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
      [input.email],
    );
    const valid = await verifyPassword(input.password, user?.password_hash ?? (await dummyHash));
    if (!user || !valid) throw new HttpError(401, 'bad_credentials', 'Email or password is incorrect');
    return this.session(user);
  }

  /** Creates or updates the admin account from ADMIN_EMAIL and ADMIN_PASSWORD. */
  async seedAdmin(email: string, password: string): Promise<void> {
    await this.db.query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, 'Admin', $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
      [randomUUID(), email.trim().toLowerCase(), await hashPassword(password)],
    );
  }

  /** The user behind a token, or null. The role is read from the database, never from the token. */
  async userFromToken(token: string): Promise<User | null> {
    let id: string | undefined;
    try {
      id = jwt.verify(token, this.secret, { algorithms: ['HS256'] }).sub as string | undefined;
    } catch {
      return null;
    }
    if (!id) return null;
    const [user] = await this.db.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id]);
    return user ?? null;
  }

  requireUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const user = token ? await this.userFromToken(token) : null;
    if (!user) throw new HttpError(401, 'unauthorized', 'Log in to continue');
    res.locals.user = user;
    next();
  };

  requireAdmin = (_req: Request, res: Response, next: NextFunction): void => {
    if ((res.locals.user as User | undefined)?.role !== 'admin') {
      throw new HttpError(403, 'forbidden', 'Only an admin can do this');
    }
    next();
  };
}
