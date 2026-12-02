# Working in this repo

## Deploy discipline (read this before touching git or Vercel)

- **Never run the `vercel` CLI.** Production deploys happen only via `git
  push` to `main` (Vercel's GitHub integration builds it automatically).
  Running `vercel`/`vercel --prod`/`vercel deploy` etc. yourself burns the
  account's daily deployment quota outside of git history and has already
  caused a 24-hour production-deploy lockout once (see the 2026-12-02
  incident below) — there is no legitimate reason to invoke it directly.
- **Don't push after every edit.** Commit locally as you go (see the hook
  below), but only run `git push origin staging` when a feature is
  actually finished, or when the user explicitly asks for it. Pushing on
  every single file save is what caused the 2026-12-02 incident.
- **Never push staging work to production.** `main` only moves via an
  explicit user-requested merge (e.g. "merge staging into main", "ship
  this to production") — never a direct push, and never implicitly.

## Branching: `staging` is the working branch, `main` is production

Every file save made via the Edit/Write tools is auto-committed **locally**
to the `staging` branch (not pushed) — the hook (`.claude/settings.local.json`,
`PostToolUse` on `Write|Edit`) explicitly checks out `staging` before
committing, regardless of whatever branch happens to be checked out
locally. Pushing `staging` to `origin` is a separate, deliberate step (see
"Deploy discipline" above) — do it when a feature is finished or the user
asks, not after every save.

This used to also `git push origin staging` automatically on every commit.
Changed 2026-12-02: a long multi-file session's ~50+ sequential auto-pushed
commits (each one its own Vercel preview build, since Vercel's GitHub
integration builds every pushed branch) burned through the Vercel account's
free-tier 100-deployments/day cap, which then blocked the actual production
deploy (`main` push) with a 24-hour "Resource is limited" lockout. The fix
is this file's rule above, not a Vercel plan upgrade — committing locally
costs nothing and pushing in batches is both safer to review and within
quota.

`main` only moves when the user explicitly asks for a merge (e.g. "merge
staging into main", "ship this to production"). That merge+push is itself
the production deploy trigger — see below. Do not push to `main` any other
way, and do not merge without being asked.

This split exists because **both** Railway's production backend and
Vercel's frontend auto-deploy from GitHub pushes (see topology below) — so
every auto-commit used to deploy straight to production with no review
step. Discovered 2026-10-25 when routine Edit-tool saves during a staging
load-test fix turned out to have been auto-deploying to production the
whole time, including a few seconds of a known-buggy intermediate commit.
Fixed by moving the hook to `staging` and re-scoping both platforms'
deploy triggers (Railway's GraphQL `deploymentTrigger*` mutations; Vercel's
is inherent to its GitHub integration, unchanged — it already only watches
`main`, it's the hook that changed).

## Auto-commit only covers Edit/Write tool calls

`npm install`, codegen scripts, or any other command that writes files
directly to disk (e.g. a Node script regenerating an image) bypasses the
hook entirely — those changes sit as uncommitted local diffs on `staging`
until something else notices.

This caused a real incident: `npm install @sentry/react` updated
`package.json`/`package-lock.json` on disk, but only `main.jsx` (edited via
the Edit tool) got auto-committed and pushed. Every Vercel build after that
failed trying to resolve `@sentry/react`, since the dependency was never
actually recorded in the pushed `package.json` — and the failure wasn't
obvious because Vercel kept serving the last successful deployment instead
of erroring visibly.

**Rule**: after running `npm install`, a codegen script, or anything else
that modifies files outside the Edit/Write tools, run `git status` and
commit those files explicitly (to `staging`) so the branch's local history
stays accurate — but don't push them any more eagerly than anything else;
see "Deploy discipline" above.

## Deployment topology

- `comonn-courier-staging.up.railway.app` — staging backend, Railway
  environment `c6b14240-0ecd-4feb-99ac-c4d8aedb3dea`, auto-deploys on every
  push to the `staging` branch (GitHub deployment trigger). Edit/Write
  auto-commits land here only once `staging` is actually pushed — see
  "Deploy discipline" above, pushes are now a deliberate batched step, not
  automatic per save.
- `api.comonn.in` — production backend (Express), Railway environment
  `15fa7dcd-4d54-499b-811a-a106abe58ada`, project
  `405354da-6292-4fe4-80e5-890f628e7a1e`. Auto-deploys on every push to
  `main` (GitHub deployment trigger) — which in practice means only when
  someone explicitly merges `staging` → `main`. Can also be deployed
  directly with `railway up --service comonn-courier --project
  405354da-6292-4fe4-80e5-890f628e7a1e --environment
  15fa7dcd-4d54-499b-811a-a106abe58ada` if a one-off deploy from local disk
  is ever needed, bypassing git — but that's the exception, not the normal
  path. Poll `railway api` for the deployment's `status` field — SUCCESS is
  the only terminal success state.
- `www.comonn.in` (and bare `comonn.in`) — frontend (React/Vite), served by
  **Vercel**, auto-deploying from pushes to `main` only — so it moves in
  lockstep with the production backend trigger above: a `staging` → `main`
  merge ships both at once. Pushes to `staging` do not touch Vercel's
  production deployment at all.
- Railway's staging `comonn-courier` service also builds and serves a copy
  of the frontend, but only reachable via its own `*.up.railway.app` URL —
  not any public domain.
- To check Vercel build status, use the Vercel dashboard or `gh api
  repos/Praneeth2495/comonn-courier/commits/<sha>/status` (shows the
  "Vercel" GitHub status check for that commit) — **not** the `vercel` CLI,
  per "Deploy discipline" above.
