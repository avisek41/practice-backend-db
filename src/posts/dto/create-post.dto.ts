import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { slugify } from '../../common/utils/slug.util.js';

function normalizeTagList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;

  const seen = new Set<string>();
  const tags: unknown[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      tags.push(item);
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = slugify(trimmed, trimmed.toLowerCase());
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(trimmed);
  }
  return tags;
}

export class CreatePostDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(5, {
    message: 'Title is too short! Must be at least 5 characters.',
  })
  title: string;

  @IsString()
  @IsNotEmpty()
  subtitle: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(10, {
    message: 'Content is too short! Must be at least 10 characters.',
  })
  content: string;

  @IsOptional()
  @IsBoolean()
  published?: boolean;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  slug?: string;

  @IsOptional()
  @Transform(({ value }) => normalizeTagList(value))
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  tags?: string[];
}
