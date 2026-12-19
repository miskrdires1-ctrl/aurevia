// Shared between jest globalSetup (plain JS) and setup-env.ts (TypeScript).
const TEST_DB = {
  port: 54331,
  database: 'aurevia_test',
  url: 'postgresql://postgres:postgres@localhost:54331/aurevia_test?schema=public',
};

const TEST_ENV = {
  DATABASE_URL: TEST_DB.url,
  DIRECT_DATABASE_URL: TEST_DB.url,
  JWT_ACCESS_SECRET: 'e2e-test-secret-0123456789abcdef0123456789abcdef',
  JWT_ACCESS_TTL: '15m',
  REFRESH_TOKEN_TTL_DAYS: '30',
  COOKIE_SECURE: 'false',
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
  THROTTLE_TTL_SECONDS: '60',
  THROTTLE_LIMIT: '100000',
  THROTTLE_REGISTER_LIMIT: '1000',
  THROTTLE_LOGIN_LIMIT: '1000',
  THROTTLE_REFRESH_LIMIT: '1000',
  THROTTLE_PUBLIC_LIMIT: '1000',
  WEB_ORIGINS: 'http://localhost:3000',
  AUTH_MAX_FAILED_ATTEMPTS: '5',
  AUTH_LOCK_MINUTES: '15',
  SEED_PLATFORM_EMAIL: 'admin@aurevia.app',
  SEED_PLATFORM_PASSWORD: 'ChangeMe_Admin_123!',
  SEED_DEMO_TENANT: 'true',
  API_PREFIX: 'api/v1',
};

module.exports = { TEST_DB, TEST_ENV };
