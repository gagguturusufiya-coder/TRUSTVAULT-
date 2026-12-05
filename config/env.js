const dotenv = require('dotenv');
const { z } = require('zod');

// Load .env only outside test runs so tests remain deterministic and isolated.
if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    MONGODB_URI: z.string().trim().optional(),
    SESSION_SECRET: z.string().min(1, 'SESSION_SECRET is required'),
    ADMIN_USERNAME: z.string().trim().min(2).max(50).default('admin'),
    ADMIN_EMAIL: z.string().trim().email().optional().or(z.literal('')),
    ADMIN_PASSWORD: z.string().optional().or(z.literal('')),
    GOOGLE_CLIENT_ID: z.string().trim().optional().or(z.literal('')),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional().or(z.literal('')),
    GOOGLE_CALLBACK_URL: z.string().trim().optional().or(z.literal('')),
    MAX_FILE_SIZE: z.coerce
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024)
      .optional(),
    MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024)
      .default(DEFAULT_MAX_UPLOAD_BYTES),
    CORS_ORIGIN: z.string().trim().optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    // Require MongoDB URI outside of test runs (tests use mongodb-memory-server).
    if (data.NODE_ENV !== 'test' && !data.MONGODB_URI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI is required outside test environment',
      });
    }

    // Enforce strong session secret in production and block placeholder values.
    if (data.NODE_ENV === 'production') {
      if (data.SESSION_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SESSION_SECRET'],
          message: 'SESSION_SECRET must be at least 32 characters in production',
        });
      }
      if (data.SESSION_SECRET.startsWith('replace-with-')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SESSION_SECRET'],
          message: 'SESSION_SECRET must not use the example placeholder in production',
        });
      }
    } else if (data.SESSION_SECRET.length < 16) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SESSION_SECRET'],
        message: 'SESSION_SECRET must be at least 16 characters',
      });
    }

    // If any Google OAuth var is set, require all three to avoid partial misconfiguration.
    const hasGoogleId = Boolean(data.GOOGLE_CLIENT_ID);
    const hasGoogleSecret = Boolean(data.GOOGLE_CLIENT_SECRET);
    if (hasGoogleId !== hasGoogleSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasGoogleId ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
        message: 'Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
      });
    }
    if ((hasGoogleId || hasGoogleSecret) && !data.GOOGLE_CALLBACK_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GOOGLE_CALLBACK_URL'],
        message: 'GOOGLE_CALLBACK_URL is required when Google OAuth is enabled',
      });
    }

    // If admin seeding is configured, require a strong password.
    if (data.ADMIN_EMAIL && (!data.ADMIN_PASSWORD || data.ADMIN_PASSWORD.length < 12)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ADMIN_PASSWORD'],
        message: 'ADMIN_PASSWORD must be at least 12 characters when ADMIN_EMAIL is set',
      });
    }
  });

/**
 * Validate environment variables without logging secret values.
 */
function validateEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const env = parsed.data;
  const maxUploadBytes = env.MAX_FILE_SIZE ?? env.MAX_UPLOAD_BYTES ?? DEFAULT_MAX_UPLOAD_BYTES;
  const corsOrigins = env.CORS_ORIGIN
    ? env.CORS_ORIGIN.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : [];

  return {
    ...env,
    MAX_UPLOAD_BYTES: maxUploadBytes,
    MAX_FILE_SIZE: maxUploadBytes,
    corsOrigins,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    googleOAuthEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  };
}

let cachedEnv = null;

function getEnv() {
  if (!cachedEnv) {
    cachedEnv = validateEnv(process.env);
  }
  return cachedEnv;
}

function resetEnvCache() {
  cachedEnv = null;
}

module.exports = {
  validateEnv,
  getEnv,
  resetEnvCache,
  DEFAULT_MAX_UPLOAD_BYTES,
};
