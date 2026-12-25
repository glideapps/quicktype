# quicktype-web

The web app at [app.quicktype.io](https://app.quicktype.io): a static
single-page app (React + Vite) that runs `quicktype-core` in the browser.

It uses `quicktype-core` from this repository, not the published npm package,
so build the core first and again after changing it.

From the repository root:

```bash
npm ci
npm run build --workspace quicktype-core
npm start --workspace quicktype-web      # dev server on http://localhost:3000
npm test --workspace quicktype-web       # unit tests
npm run build:web                        # core + production build into packages/quicktype-web/build
npm run preview --workspace quicktype-web
```

## Deployment

Vercel (project `quicktype/app-quicktype-io`) builds this directory using
`vercel.json`. Merging to `master` deploys to production, including any
unreleased `quicktype-core` changes. Pull requests get a preview deployment;
those from forks need a Vercel team member to authorize them.

Before authorizing a fork's preview, read the whole diff, including
`package.json`, the lockfile, `vercel.json` and build scripts. The build runs
that code. `.github/CODEOWNERS` lists who reviews changes before they ship.

If a deployment is blocked because the git author needs access, add the author
to the `quicktype` Vercel team, then redeploy.

The About panel shows the latest release tag that the build contains and how
many commits it is ahead. `build-info.ts` reads them from git at build time, so
a new release shows up with the next deployment after it is tagged.

## Analytics

Google Analytics 4 is loaded in `index.html`. PostHog is initialized in
`src/analytics.ts`, whose event helpers send to both. The IDs in those files are
public client identifiers, not secrets.
