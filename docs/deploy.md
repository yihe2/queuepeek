# Deploy

Queuepeek is a static site: one HTML file, one script, one stylesheet. There is no server code, so any static host works. The repository deploys itself to GitHub Pages.

## GitHub Pages

`.github/workflows/pages.yml` runs on every push to `master`, and by hand from the Actions tab:

1. install dependencies
2. `npm test`, so a red test suite never deploys
3. `npm run build`
4. upload `dist/` and publish it to Pages

**One-time setup:** in the repository, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**. The first run after that publishes to `https://<user>.github.io/<repository>/`. The URL also appears on the workflow run.

The build uses relative asset paths (`base: "./"` in `vite.config.ts`), so it works under any repository name without configuration. It also works from a sub-folder on another host.

## Local Preview

```text
npm run build
npm run preview
```

`preview` serves `dist/` the same way Pages will. Run it before tagging a release; `npm run dev` hides path mistakes that only show up in the built site.

## What The Hosted Page Does With Data

The same as the local one, which is nothing remote:

- Dumps are read with the File API and parsed in the tab. They are never sent anywhere. The site makes no network requests after it loads.
- Sessions are stored in IndexedDB for the page's origin. On Pages that origin is `<user>.github.io`, which every Pages site of that user shares. Session data is namespaced by Queuepeek's database name, but treat a shared browser profile as shared.
- **Try the sample** loads the built-in checkout demo, which is bundled into the script. It contains no real data.

Even so, a team that may not put production payloads in a browser tab on a public URL should run the local build instead.
