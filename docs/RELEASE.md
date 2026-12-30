# Release checklist

Nothing below happens until the owner says yes to this list. **Owner** marks a step only they can do. The rest is run for them, in this order.

**Pushing `main` deploys the website.** The Vercel project is connected to this GitHub repo, so its settings come before the push.

## 0. Before asking

- [x] Every line in [REQUIREMENTS.md](REQUIREMENTS.md) is `verified`, or waits on a step below or on the owner (A13 and A28 are two small things to do on their own Mac)
- [x] A clean clone passes (29 Dec; repeat on the commit that is pushed): both Pythons, `scripts/new_user_test.sh`, `npm ci && npm test && npm run build && npm audit` in `web/`
- [x] (29 Dec; repeat before the push) The repo and its whole history hold no names, home paths, email addresses or keys (D15)
- [x] A reviewer who built none of it has read the code against REQUIREMENTS.md (F6)

## 1. Supabase

- [x] **Owner.** (29 Dec: Supabase accepts the site's return address) Dashboard, project `cmux-wrapped` > Authentication > URL Configuration. Site URL: `https://cmux-wrapped.vercel.app`. Redirect URLs > Add URL: `https://cmux-wrapped.vercel.app/auth/callback`. Save
- [x] (29 Dec) Apply the new migration (`supabase db push`), then run `supabase/tests/access.sql` and `supabase/tests/security.test.mjs` against the live project, and check the security advisor. Then look for test data that a stopped run left, and delete only that: users `test-%@example.com`, shares with no profile, `rate_limits` keys `test:%`
- [ ] **Owner**, after that last live test run, because its test users sign in by email. Authentication > Sign In / Providers > Email: off. GitHub stays on
- [ ] **Owner.** Project Settings > API Keys > Legacy API Keys > Disable. The site uses only the new publishable and secret keys

## 2. Vercel, before the push

- [x] (29 Dec) Project `cmux-wrapped` > Settings > Build and Deployment: Framework Preset `Next.js`, Root Directory `web`, "Include source files outside of the Root Directory in the Build Step" on
- [x] (29 Dec) Settings > Environment Variables, **Production only**, so a preview of someone's pull request never holds a key: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (sensitive), `IP_HASH_SECRET` (sensitive, newly generated, 32 bytes), `SITE_URL` = `https://cmux-wrapped.vercel.app`, `BOARDS_ENABLED` = `1`. They are piped from the ignored local file, never printed

## 3. Repo and site

- [x] (29 Dec) Push `main` over HTTPS. This starts the CI and a deployment
- [x] (30 Dec) Merge the branch `one-point-oh` (the new design) into `main` and push it. The live site was then compared with a local build of the same commit: front page, sample deck, privacy page, styles and scripts are the same, apart from Vercel's own folder names for script files
- [x] **Owner.** (on since 29 Dec) GitHub repo > Settings > Advanced Security > Private vulnerability reporting > Enable. [SECURITY.md](../SECURITY.md) relies on it, and so does the privacy page, for people who lost the key to their link
- [ ] CI is green, `web` job included. The README's GIF loads from GitHub (30 Dec). At 75a05e9 the website and Python 3.9 jobs passed; the 3.15 job never started, because GitHub had no Mac runner free in three tries. The same tests pass on 3.15 on the owner's Mac
- [x] (29 Dec) Compare the live site with a local build. `/api/health` answers 200. The Vercel cron is listed. Run the `health` workflow by hand once and see it pass.
- [x] (29 Dec) Make the `health` workflow fail once (`gh workflow run health -f path=/nope`), and confirm that GitHub's email arrives

## 4. Live tests (F2)

- [ ] Share from a temporary home folder with invented logs, open it signed out, and check the preview image in X, iMessage and Discord (**Owner** pastes the link)
- [ ] **Owner.** Sign in with GitHub, claim, join the public board. This is the first proof that the GitHub secret is right
- [ ] **Owner.** With a second GitHub account: join a friend board, then be removed from it
- [x] (29 Dec, and again on the new design on 30 Dec) Share again, unshare, and see the page and image both return 404
- [ ] **Owner.** Delete the second account, and check that its profile row is gone
- [x] (29 Dec) Vercel's address header can't be set by a visitor (D10). A signed-in user can't edit their identity record (section 9 of [ARCHITECTURE.md](ARCHITECTURE.md))
- [ ] An outage: `vercel deploy --prod --skip-domain -e SUPABASE_URL=https://database-is-down.invalid` from a clean export, which leaves the public site alone. On that deployment's own address, a link visited on the public site still loads with its image, and an unvisited one says to try later. **Owner** opens them, because the address asks for a Vercel login. Then delete that deployment
- [x] (29 Dec; on the new design on 30 Dec, a new link only) Send `OPTIONS` and `POST` to the page and image of a link nobody has opened, and again to one opened more than an hour ago. Each gets a 405, and a `GET` afterwards still gets the deck and the picture
- [ ] Vercel > Usage: `web/proxy.ts` runs on every visit under `/s/`, so check that function invocations and active CPU after these tests leave plenty of the free quota (1,000,000 and 4 hours a month)
- [ ] If sign-in or the boards fail here, set `BOARDS_ENABLED` to `0`, redeploy, and continue. Share links don't depend on them

## 5. PyPI

- [ ] **Owner.** <https://pypi.org/manage/account/publishing/> > Add a new pending publisher > GitHub. Project name `cmux-wrapped`, owner `arushatre`, repository `cmux-wrapped`, workflow `publish.yml`, environment `pypi`. Add
- [ ] Date the 0.1.0 entry in `CHANGELOG.md`, then tag and push `v0.1.0`. The workflow tests, builds and publishes with no stored token
- [ ] `uvx cmux-wrapped --demo` and `scripts/new_user_test.sh` against the published version, in a clean home folder (F5)
- [ ] Change the install commands from `git+https://github.com/arushatre/cmux-wrapped` to `cmux-wrapped` everywhere (`git grep -l git+https`), test, push

## 6. After

- [ ] Homebrew: create the public repo `arushatre/homebrew-tap` with a formula for the PyPI release, then `brew install arushatre/tap/cmux-wrapped` on a clean setup (E11)
- [ ] **Owner.** Posts from [LAUNCH.md](LAUNCH.md), with the `[SHARE]` and `[BOARDS]` tags settled

## If something goes wrong

- **The site:** Vercel > Deployments > the last good one > Promote to Production. Migrations only add things, so the older version still runs on the newer database.
- **The boards:** `BOARDS_ENABLED` = `0`, then redeploy.
- **A PyPI release:** yank it on pypi.org (**Owner**), then publish a fixed version. A version number can't be reused.
- **A leaked secret key:** Supabase > Project Settings > API Keys: make a new secret key, put it in Vercel, redeploy, then delete the old one.
