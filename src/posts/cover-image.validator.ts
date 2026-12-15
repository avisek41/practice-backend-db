import { FileValidator } from '@nestjs/common';

export const MAX_COVER_IMAGE_BYTES = 3 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const SIGNATURES: Array<{
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  matches: (buffer: Buffer) => boolean;
}> = [
  {
    mime: 'image/jpeg',
    matches: (buffer) =>
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff,
  },
  {
    mime: 'image/png',
    matches: (buffer) =>
      buffer.length >= PNG_SIGNATURE.length &&
      buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE),
  },
  {
    mime: 'image/webp',
    matches: (buffer) =>
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

type CoverFile = {
  buffer?: Buffer | Uint8Array;
  mimetype?: string;
};

export class CoverImageValidator extends FileValidator {
  constructor() {
    super({});
  }

  isValid(file?: unknown): boolean {
    const candidate = singleFile(file);
    const buffer = toBuffer(candidate?.buffer);
    if (!buffer || !candidate?.mimetype) return false;
    const detected = SIGNATURES.find((signature) => signature.matches(buffer));
    return detected?.mime === candidate.mimetype;
  }

  buildErrorMessage(): string {
    return 'Cover image must be a JPEG, PNG, or WebP file';
  }
}

function singleFile(file: unknown): CoverFile | undefined {
  if (!file || Array.isArray(file) || typeof file !== 'object') return undefined;
  return file as CoverFile;
}

function toBuffer(value?: Buffer | Uint8Array): Buffer | undefined {
  if (!value) return undefined;
  if (Buffer.isBuffer(value)) return value;
  return Buffer.from(value);
}
