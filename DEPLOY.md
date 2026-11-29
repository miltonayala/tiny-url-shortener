# Deploying TinyLink to Vercel from GitHub

Repo: https://github.com/miltonayala/tiny-url-shortener

## 1. Connect the repo to GitHub

```sh
cd tiny-shortener
git remote add origin https://github.com/miltonayala/tiny-url-shortener.git
```

Log in to GitHub as the owner account (`miltonayala`):

```sh
gh auth login            # or: ! gh auth login in the Claude Code prompt
gh auth switch -u miltonayala
```

Commit as the owner:

```sh
git -c user.name=miltonayala -c user.email=miltonayala1704@gmail.com commit -m "message"
git push origin main
```

To fix the author of commits already made, see section 6.

## 2. Import the repo in Vercel

1. Go to vercel.com/new and choose **Import Git Repository**.
2. Grant Vercel access to `miltonayala/tiny-url-shortener` if it doesn't appear.
3. Keep the defaults: framework Vite, root `./`.

## 3. Set environment variables (Production)

In **Project → Settings → Environment Variables**:

| Name | Value |
|---|---|
| `DATABASE_URL` | Postgres connection string (Supabase) |
| `JWT_SECRET` | Long random string |
| `EMAIL_API_URL` | Apps Script web app URL, ending in `/exec` |
| `EMAIL_API_KEY` | Email provider key (rotate it if it was ever shared) |
| `PUBLIC_BASE_URL` | `https://yourdomain.com` (include `https://`) |

Environment variables apply only to deployments made after they're set. Redeploy after changing them.

## 4. Add the domain

**Project → Settings → Domains**: add the domain, follow Vercel's DNS instructions, and set it as primary.

## 5. Deploy and verify

- Deploy by pushing to `main`. Vercel builds each push automatically.
- Don't rely on **Redeploy** from an old deployment. It rebuilds that old commit, not the latest `main`.
- Check the **Deployments** tab. The new deployment should show **Source: main** with your latest commit message.
- Check the footer on the live site. It shows `v<version> · <commit>`, which should match the latest commit.
- Create a short link: its URL should start with your domain.
- Open a short link: it should redirect.
- Open `/api/docs/`: the endpoints should be listed.

## 6. Fix commit authors (only if needed)

Rewriting the latest commit and force-pushing:

```sh
git -c user.name=miltonayala -c user.email=miltonayala1704@gmail.com commit --amend --no-edit --author="miltonayala <miltonayala1704@gmail.com>"
git push --force-with-lease origin main
```

Only do this on your own unshared branch. Rewriting older commits uses `git filter-branch` and changes all their hashes.

## 7. Database migrations

Migrations live in `ASN-Homework/supabase/migrations/` (outside the repo). Apply them only after the code that no longer needs the old column is live.

- `*_drop_shortened_url.sql`: drops `url_urls.shortened_url`. Links are now built from `PUBLIC_BASE_URL` plus the custom handle or ID.

Run them in the Supabase SQL editor, or with `psql "$DATABASE_URL" -f <file>`.

## 8. Make a user admin

Admins are users whose `role_id` points to the `admin` row in `rol_roles`:

```sql
UPDATE usr_users
SET role_id = (SELECT id FROM rol_roles WHERE role_name = 'admin')
WHERE username = '<username>';
```

The user must log out and back in, because the role is stored in the login token.
