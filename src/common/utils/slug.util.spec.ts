import { nextAvailableSlug, slugify, slugWithSuffix } from './slug.util.js';

describe('slugify', () => {
  it('turns a title into lowercase kebab-case', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('strips diacritics and special characters', () => {
    expect(slugify('Crème Brûlée & NestJS!')).toBe('creme-brulee-nestjs');
  });

  it('collapses repeated hyphens and trims the edges', () => {
    expect(slugify('  --Hello___World--  ')).toBe('hello-world');
  });

  it('falls back when the input has no usable characters', () => {
    expect(slugify('!!!')).toBe('post');
    expect(slugify('   ')).toBe('post');
    expect(slugify('', 'untitled')).toBe('untitled');
  });
});

describe('slug collision suffixing', () => {
  it('returns the base slug when it is free', () => {
    expect(nextAvailableSlug('hello-world', [])).toBe('hello-world');
    expect(slugWithSuffix('hello-world', 1)).toBe('hello-world');
  });

  it('appends -2, -3, and so on when the base is taken', () => {
    expect(nextAvailableSlug('hello-world', ['hello-world'])).toBe(
      'hello-world-2',
    );
    expect(
      nextAvailableSlug('hello-world', ['hello-world', 'hello-world-2']),
    ).toBe('hello-world-3');
    expect(slugWithSuffix('hello-world', 2)).toBe('hello-world-2');
  });
});
