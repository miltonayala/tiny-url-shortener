// OpenAPI spec for the TinyLink API. Kept as a plain object so it ships with the function
// (comment-based generation reads source files, which Vercel does not bundle).
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const json = (schema: object) => ({ 'application/json': { schema } });
const error = { description: 'Error', content: json({ type: 'object', properties: { error: { type: 'string' } } }) };
const urlRecord = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    original_url: { type: 'string' },
    custom_url_handle: { type: 'string', nullable: true },
    shortened_url: { type: 'string' },
    created_by: { type: 'string', nullable: true },
    expiration_date: { type: 'string', format: 'date-time', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
  },
};
const bearer = [{ bearerAuth: [] }];

export const openApiSpec = {
  openapi: '3.0.0',
  info: { title: 'TinyLink API', version: '0.1.1', description: 'URL shortener API. Short links redirect at /{slug}.' },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  },
  paths: {
    '/api/shorten': {
      post: {
        summary: 'Create a short URL (guest or authenticated)',
        description: 'Guests get links that expire after one year. Authenticated users get links that never expire. Guests are limited to 5 links per hour per IP.',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['original_url'],
            properties: {
              original_url: { type: 'string', example: 'https://example.com/some/long/path' },
              custom_url_handle: { type: 'string', description: '3-30 lowercase letters, digits or hyphens', example: 'my-link' },
            },
          }),
        },
        responses: {
          201: { description: 'Created', content: json(urlRecord) },
          400: error,
          403: error,
          409: error,
          429: error,
        },
      },
    },
    '/api/auth/send-code': {
      post: {
        summary: 'Email a 6-digit verification code before sign-up',
        requestBody: { required: true, content: json({ type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } }) },
        responses: {
          200: { description: 'Code sent', content: json({ type: 'object', properties: { verificationToken: { type: 'string' } } }) },
          400: error,
          409: error,
          500: error,
        },
      },
    },
    '/api/auth/verify-code': {
      post: {
        summary: 'Check the verification code and receive an email token',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['email', 'code', 'verificationToken'],
            properties: {
              email: { type: 'string', format: 'email' },
              code: { type: 'string', example: '123456' },
              verificationToken: { type: 'string' },
            },
          }),
        },
        responses: {
          200: { description: 'Verified', content: json({ type: 'object', properties: { emailToken: { type: 'string' } } }) },
          400: error,
        },
      },
    },
    '/api/auth/register': {
      post: {
        summary: 'Create an account (requires a verified email token)',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['username', 'email', 'password', 'emailToken'],
            properties: {
              username: { type: 'string' },
              email: { type: 'string', format: 'email' },
              password: { type: 'string', format: 'password' },
              emailToken: { type: 'string' },
              fingerprint: { type: 'object' },
            },
          }),
        },
        responses: {
          201: { description: 'Created', content: json({ type: 'object', properties: { token: { type: 'string' }, user: { type: 'object' } } }) },
          403: error,
          409: error,
        },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Log in with username or email',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['identifier', 'password'],
            properties: { identifier: { type: 'string' }, password: { type: 'string', format: 'password' } },
          }),
        },
        responses: {
          200: { description: 'Logged in', content: json({ type: 'object', properties: { token: { type: 'string' }, user: { type: 'object' } } }) },
          401: error,
        },
      },
    },
    '/api/urls': {
      get: {
        summary: 'List your URLs (all URLs for admins)',
        security: bearer,
        responses: {
          200: { description: 'URLs', content: json({ type: 'array', items: urlRecord }) },
          401: error,
        },
      },
    },
    '/api/urls/{id}': {
      parameters: [idParam],
      patch: {
        summary: 'Edit the original URL or custom handle',
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            properties: { original_url: { type: 'string' }, custom_url_handle: { type: 'string' } },
          }),
        },
        responses: {
          200: { description: 'Updated', content: json(urlRecord) },
          400: error,
          401: error,
          404: error,
        },
      },
      delete: {
        summary: 'Soft-delete a URL',
        security: bearer,
        responses: {
          200: { description: 'Deleted', content: json({ type: 'object', properties: { deleted: { type: 'boolean' } } }) },
          401: error,
          404: error,
        },
      },
    },
    '/api/{slug}': {
      parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' }, description: 'Short ID or custom handle' }],
      get: {
        summary: 'Get the original URL for a short slug as JSON',
        responses: {
          200: { description: 'Found', content: json({ type: 'object', properties: { original_url: { type: 'string' } } }) },
          404: error,
        },
      },
    },
  },
};
