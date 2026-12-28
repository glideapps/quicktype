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

## Trace

The Trace button in the toolbar connects the parts of the JSON to the types
that they became, and says why. It is off by default, and `trace=true` in the
URL turns it on (`threads=true` too, its old name).
`quicktype-core` reports the lines of each type when it runs with `traceTypes`,
and `src/threads.ts` follows the JSON with those types to find where they come
from. Ribbons between the panes connect them, and an output without room for the
reasons beside the code shows them above a type's declaration. Trace needs both
panes, so it is off where only one shows, such as on phones, and in pages that
embed the app.

## Options that matter

The Other tab of the options puts those that wouldn't change the current code
under a fold, such as "Detect UUIDs" when the JSON has none. After generating
code, `src/optionEffects.ts` generates it again with each option changed and
compares, so nothing there needs updating for new languages or options. When
the input is too large for that, only the options that the language never uses
go under the fold.

## Deployment

Vercel (project `quicktype/app-quicktype-io`) builds this directory using
`vercel.json`. Merging to `master` deploys to production, including any
unreleased `quicktype-core` changes. Pull requests get a preview deployment;
those from forks need a Vercel team member to authorize them.

If a deployment is blocked because the git author needs access, add the author
to the `quicktype` Vercel team, then redeploy.

The About panel shows the latest release tag that the build contains and how
many commits it is ahead. `build-info.ts` reads them from git at build time, so
a new release shows up with the next deployment after it is tagged.

## Analytics

Google Analytics 4 is loaded in `index.html`. PostHog is initialized in
`src/analytics.ts`, whose event helpers send to both. The IDs in those files are
public client identifiers, not secrets. PostHog requests go through
`https://ingest.honeydog.app` by default. UI links and static assets stay on
PostHog. Set `VITE_POSTHOG_HOST` at build time to override the intake host.
