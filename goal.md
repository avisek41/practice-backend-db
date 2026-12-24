# Blog API Project Goals

Here is the grand vision of exactly what we are building for this Blog API, from Phase 0 all the way to Phase 8!

### ✅ Phase 0: The Basics (COMPLETED!)

- **What we did:** Built the foundation. We created the `Post` database table, the Controller, and the Service.
- **Where we are at:** The API works! You can successfully Create, Read, Update, and Delete blog posts.

### ✅ Phase 1: Data Validation (COMPLETED!)

- **The Problem:** Right now, someone could send a blank post or a title made of numbers, and our server would crash.
- **What we built:** Added strict rules (`@IsString()`, `@IsNotEmpty()`, `@MinLength()`) to DTOs and enabled global validation pipes.

### ✅ Phase 2: Database Relationships (COMPLETED!)

- **The Problem:** Posts don't just appear out of nowhere; they are written by people!
- **What we built:** Created the `User` model in Prisma and linked it to `Post` with a 1-to-many relationship (`authorId` / `@relation`).

### ✅ Phase 3: User Authentication (Login / Signup) (COMPLETED!)

- **The Problem:** We need a way for humans to register an account and log in.
- **What we built:** Built `/signup` and `/login` endpoints with `bcrypt` password hashing and secure dual-token JWTs (Access + Refresh tokens).

### ✅ Phase 4: Authorization (Security & Ownership) (COMPLETED!)

- **The Problem:** Right now, anyone on the internet can send a `DELETE /posts/1` request and delete your blog post!
- **What we built:** Created `AuthGuard` protecting endpoints with Bearer tokens, and added strict ownership checks ensuring users can only modify/delete their own posts.

### ✅ Phase 5: Pagination & Filtering (COMPLETED!)

- **The Problem:** What happens when our app has 10,000 blog posts? If a user hits `GET /posts`, the server will try to send 10,000 posts at once and crash!
- **What we built:** Implemented query parameters (`?page=1&limit=10&published=true`) using Prisma `skip`, `take`, and `where` filtering.

### ✅ Phase 6: Automated Testing (COMPLETED!)

- **The Problem:** Manually testing every single route in Swagger every time you change a line of code is exhausting.
- **What we built:** Automated test suite with Vitest verifying controllers and services run cleanly and reliably.

---

### ✅ Phase 7: Image Upload (Post Cover Images) (COMPLETED!)

- **The Problem:** Real blogs have cover images, but so far our API only accepts text JSON (`application/json`). Databases should not store heavy image files directly (it degrades database performance), and we must prevent users from uploading oversized or malicious files (like `.exe` or `.sh`).
- **What we built:**
  1. Added nullable `coverImageUrl` and `coverImagePath` columns on `Post`. The database stores the public URL and the Supabase object key, not the image bytes.
  2. `POST /posts/:id/cover` and `DELETE /posts/:id/cover` accept multipart uploads, require a Bearer token, and allow only the post's author to change the cover.
  3. `ParseFilePipe` enforces a 3MB limit and allows only JPEG, PNG, and WebP after checking magic bytes.
  4. Object keys are `posts/{id}/{uuid}.{ext}`, derived from the validated MIME type. Replacing a cover, clearing it, or deleting the post removes the old Supabase object.
  5. Swagger UI at `/api` includes a file picker for the cover upload.

---

### ✅ Phase 8: Core Blog Features (COMPLETED!)

- **The Problem:** A publishing API needs stable URLs, taxonomy, discussion, and reader actions. Drafts must stay private while those features are added.
- **What we built:**
  1. Unique post slugs, generated from the title (or an explicit slug) and kept stable unless the author sends a new slug. `GET /posts/slug/:slug` uses the same draft-privacy rule as `GET /posts/:id`.
  2. Tags with an explicit `PostTag` join table. Create/update accept up to 10 tags, and `GET /tags` returns published post counts only.
  3. `GET /posts` supports `search`, `tag`, `sortBy`, and `order`, always combined with the existing visibility filter so drafts never leak through search.
  4. Comments on visible posts, with author-only edit/delete and safe author fields (`id`, `email`).
  5. Toggleable likes and bookmarks. `GET /posts/bookmarks` omits posts that were later unpublished by another author.
