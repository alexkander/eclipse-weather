# Deployment

The build is a static `dist/` folder with relative paths (`base: './'`). The same build is published to two places. The repository is <https://github.com/alexkander/eclipse-weather>.

| Target | URL | Workflow |
| --- | --- | --- |
| GitHub Pages | <https://alexkander.github.io/eclipse-weather/> | `.github/workflows/pages.yml` |
| Home lab S3 (Garage) | <https://alexkander.dev/eclipse-weather/> | `.github/workflows/deploy-homelab.yml` |

## GitHub Pages

- Runs on every push to `main` and on manual dispatch: `npm ci`, `npm run build`, `actions/upload-pages-artifact`, `actions/deploy-pages`.
- One-time setup: in *Settings → Pages*, set *Source* to **GitHub Actions**.

## Home lab S3 (Garage)

- **Bucket:** `eclipse-weather.alexkander.dev`, with Garage website mode on (`index.html` per directory, `404.html` as the error document). This is only the bucket name, not the public URL.
- **Public URL:** the infrahomelab ingress routes `https://alexkander.dev/eclipse-weather/*` to the bucket, stripping the `/eclipse-weather` prefix, and redirects `/eclipse-weather` to `/eclipse-weather/`. The former address `https://eclipse-weather.alexkander.dev` answers with a 301 to the new URL. The trailing slash matters: every app path is relative (`base: './'`).
- **Endpoint:** `https://s3.home.alexkander.dev`, path-style, region `garage`. It is reachable **only from the LAN or the tailnet**, so the GitHub-hosted runner first joins the tailnet with `tailscale/github-action` (pinned to v4.4.0, OIDC, `tags: tag:ci`).
- **Trigger:** push to `main`, ignoring `docs/**` and `*.md`, plus manual dispatch. Concurrency group `deploy-homelab`; a running deployment is never cancelled.

**Configuration (repository settings):**

| Kind | Name | Use |
| --- | --- | --- |
| Secret | `GARAGE_ACCESS_KEY_ID` | Mapped to `AWS_ACCESS_KEY_ID`. If it is empty, the job emits a notice and skips every step. |
| Secret | `GARAGE_SECRET_ACCESS_KEY` | Mapped to `AWS_SECRET_ACCESS_KEY`. |
| Variable | `TS_OAUTH_CLIENT_ID` | Tailscale OAuth client for the OIDC exchange. |
| Variable | `TS_AUDIENCE` | Audience of the Tailscale trust credential. |

**Main-only constraint.** The Tailscale trust credential is bound to `refs/heads/main`. A workflow dispatched from any other branch or tag fails the token exchange and never reaches the S3.

### `scripts/deploy-s3.sh`

1. Requires `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. `S3_ENDPOINT`, `S3_BUCKET` and `AWS_DEFAULT_REGION` default to the values above.
2. **Outside CI** (no `CI` variable), it refuses to deploy unless the working tree is clean and `HEAD` equals `origin/main`.
3. Runs `npm run build`, then publishes in three steps:
   1. `dist/assets` → `assets/`, with `Cache-Control: public, max-age=31536000, immutable`. Asset names carry content hashes.
   2. `dist` → bucket root, excluding `assets/*`.
   3. Stale objects are removed. `s3api list-objects-v2` lists the bucket, a small Node step compares the keys with the files in `dist/`, and the missing ones are deleted with `s3api delete-objects` in batches of at most 1000. Every deleted key is printed, and any per-key error fails the run. Deleting comes last, so no published page ever points to an asset that is already gone. It is not `s3 sync --delete`, because Garage rejects single `DeleteObject` requests whose SigV4 signature lacks `content-length` (Garage issue #805), which is how aws-cli v2 sends them; the batch `DeleteObjects` call is a signed POST with a body, so it works.
4. Prints the short SHA that was deployed.

The AWS CLI is preinstalled on `ubuntu-latest`. A local run needs it installed.

### Not-found pages

Garage has no single-page-app fallback: an unknown path returns `404.html` with status 404. `public/404.html` is copied into `dist/` by Vite, and is a plain page with absolute links to `/eclipse-weather/` and `/eclipse-weather/privacy.html`, because it can be served at any depth. Both targets serve the app under that path, and GitHub Pages uses the same file.

### Rollback

Deploy an earlier state of `main` again. Either:
- revert on `main` and push, or run the workflow by dispatch on `main`; or
- from a machine on the LAN or tailnet, check out the commit to restore and run `CI=1 AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… ./scripts/deploy-s3.sh`. `CI=1` skips the clean-tree and `origin/main` checks.

## Commit hash

`vite.config.ts` injects `__COMMIT__`: `GITHUB_SHA` in CI, otherwise `git rev-parse HEAD`, or empty if neither is available. The status bar shows the first 7 characters, linked to the commit on GitHub. Nothing is shown when the value is empty. Both targets publish the same build.
