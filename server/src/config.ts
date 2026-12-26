const production = process.env.NODE_ENV === 'production';

/** Required in production. Locally, a fallback keeps setup to one command. */
function required(name: string, fallback: string | undefined): string | undefined {
  const value = process.env[name];
  if (value) return value;
  if (production) throw new Error(`Set ${name} before starting in production`);
  return fallback;
}

// 2.2 seconds leaves room for a slow moment on a small server before the 3 second limit.
const interval = Number(process.env.BALL_INTERVAL_MS || 2200);
if (!(interval >= 500 && interval <= 2800)) {
  throw new Error('BALL_INTERVAL_MS must be 500 to 2800: the brief needs a ball at least every 3 seconds');
}

export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: required('DATABASE_URL', undefined),
  jwtSecret: required('JWT_SECRET', 'local-development-only')!,
  adminEmail: process.env.ADMIN_EMAIL,
  adminPassword: process.env.ADMIN_PASSWORD,
  ballIntervalMs: interval,
  ai: {
    apiKey: process.env.GROQ_API_KEY || undefined,
    baseUrl: process.env.AI_BASE_URL || undefined,
    writer: process.env.AI_WRITER_MODEL || 'openai/gpt-oss-120b',
    fast: process.env.AI_FAST_MODEL || 'openai/gpt-oss-20b',
  },
};
