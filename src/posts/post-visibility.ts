import { Prisma } from '@prisma/client';

// Drafts belong to their author. Everyone else, including anonymous callers
// who pass published=false, receives published posts only.
export function visiblePostsWhere(
  published: boolean | undefined,
  viewerId?: number,
): Prisma.PostWhereInput {
  if (published === false && viewerId !== undefined) {
    return { published: false, authorId: viewerId };
  }
  return { published: true };
}
