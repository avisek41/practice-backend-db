import {
  createCorsOptions,
  DEFAULT_DEV_CORS_ORIGINS,
  parseCorsOrigins,
} from './cors.util.js';

describe('parseCorsOrigins', () => {
  it('parses multiple origins and trims whitespace', () => {
    expect(
      parseCorsOrigins(' https://app.example.com, http://localhost:5173 '),
    ).toEqual(['https://app.example.com', 'http://localhost:5173']);
  });

  it('ignores empty entries', () => {
    expect(parseCorsOrigins('https://a.example, , ,https://b.example,')).toEqual(
      ['https://a.example', 'https://b.example'],
    );
  });

  it('returns an empty list when unset or blank', () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins('')).toEqual([]);
    expect(parseCorsOrigins('  ,  ')).toEqual([]);
  });
});

describe('createCorsOptions', () => {
  it('allows only configured origins with credentials', () => {
    expect(
      createCorsOptions({
        CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
        NODE_ENV: 'production',
      }),
    ).toEqual({
      origin: ['https://app.example.com', 'https://admin.example.com'],
      credentials: true,
    });
  });

  it('falls back to localhost origins outside production', () => {
    expect(createCorsOptions({ NODE_ENV: 'development' })).toEqual({
      origin: DEFAULT_DEV_CORS_ORIGINS,
      credentials: true,
    });
  });

  it('denies cross-origin browser access in production when unset', () => {
    expect(createCorsOptions({ NODE_ENV: 'production' })).toEqual({
      origin: false,
      credentials: true,
    });
  });
});
