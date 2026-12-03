# SentryPhi website

Public site: https://sentryphi.me/

This is a Next.js static export deployed to Cloudflare Pages. It is separate from
the Electron application in `app/frontend` and the Python backend in `app/backend`.

## Run and build

From this directory:

```sh
npm ci
npm run dev
npm run lint
npm run build
```

The build output is `out/`. Cloudflare Pages uses `website` as the root directory,
`npm run build` as its build command and `out` as the output directory. The existing
Git integration publishes changes from its configured production branch.

## Downloads

The Windows button requests the public GitHub latest stable release metadata at
click time and selects its uploaded `Sentryphi-Setup-*.exe` asset. It never pins
an installer version at website build time. Publish the installer in a stable
GitHub release marked latest. Drafts and prereleases are not offered by this button.

If GitHub is unavailable, rate-limited or has no suitable installer, the page
offers a retry and a link to the latest release. Without JavaScript, the same
anchor opens GitHub. The separate “All releases” link opens the release history.
No access token or server function is required.

Run resolver checks with `npm run test:releases` on Node 22.18 or newer (the tests
use Node's native TypeScript support). Website builds can use the Node version
supported by the installed Next.js package.

## Content and branding

Articles live under `src/app/blog/`. Add new article URLs to `public/sitemap.xml`
and `src/components/Breadcrumbs.tsx`, and link them from the blog index.
Keep canonical trailing slashes. Article dates describe content publication;
product release numbers and roadmap dates are not displayed on the site.

`public/brand-mark.svg` is the source for the favicon, SVG icon and Apple touch icon.
`node scripts/generate-icons.mjs` regenerates them using the Sharp dependency
provided by Next.js. Commit the generated icon files so production builds do not
need to regenerate them.

GA4 configuration is in `public/analytics-id.txt`, with an optional
`NEXT_PUBLIC_GA4_MEASUREMENT_ID` build override. Analytics loads only after consent.
The Windows button retains the `download_click` event hook.

Internal milestone archives, evidence and build caches are ignored by Git.
