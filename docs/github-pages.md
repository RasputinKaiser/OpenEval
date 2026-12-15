# Public project website

[Try Collection and the reader](https://rasputinkaiser.github.io/OpenEval/#explore) without installing OpenEval. The static site runs in the browser. The Node and SQLite application runs separately on your machine. The website has no connection to your local sessions.

## What the tour shows

- **Collection and the reader** share one selection. Each of the 12 weekly bars uses session counts from the fictional release archive. Each week opens one hand-written example. Search covers the conversation, agent, date, project, recorded note and tool result. It searches the 12 samples, not all 681 sessions in the release captures.
- **Screenshots** come from the production app with the 681-session demo. The four JPEGs match the v0.3.0 release assets. Two older PNGs remain available at their original URLs. See [capture provenance](../media/screenshots/README.md).
- **[One damn chat](https://rasputinkaiser.github.io/OpenEval/#film)** opens with aggregate personal usage figures, then follows the fictional Nightjar project. The 130.28B total includes repeated cache reads. Playback starts on request.
- **Evaluations** uses illustrative results. Select a run and inspect the attempts to see how a failure leads to the relevant exchange. The three playable references come from the repository's visual coding cases.

## Edit and preview

Edit `site/index.html`, `site/styles.css` and `site/site.js`. Build the public folder and check the result with Node 22.

```sh
node scripts/build-pages.mjs
node scripts/check-pages.mjs
node --check site/site.js
python3 -m http.server 3180 --bind 127.0.0.1 --directory .pages-dist
```

Open [the local preview](http://127.0.0.1:3180/). To test film chapter jumps, serve the same folder with a server that supports HTTP byte ranges. Some versions of Python's simple server only support full downloads.

Check the following before publishing.

1. Select a week with the mouse, arrow keys, Home and End. Search for `tide`, step through both results, try a query with no matches and clear it. Check that a hit in a note or tool result opens the right view.
2. Switch themes, check a narrow phone layout, and try opening and dismissing the mobile menu from the keyboard. Check the layout with reduced motion.
3. Open each full-size screenshot, play a film chapter and compare the installation command to the README.
4. Select an evaluation, filter for failures, inspect an attempt, then close the dialog with Escape. Try the first route attempt on Baseline and Prompt revision. Jump to the reference, change scenes and stop playback.

## Publish

The build reads the package version and case count, then copies an explicit list of assets into `.pages-dist/`. Manrope and Fraunces are self-hosted Latin variable fonts from Fontsource. Their SIL Open Font Licenses travel with the fonts in `site/fonts/`. The build gives CSS and JavaScript a content revision.

The checks compare the released film, poster and gallery images against reviewed SHA-256 hashes. Review new media before updating the hashes. Keep local databases, personal transcripts, environment files, production notes and raw captures outside the artifact. A playable reference loads in a sandboxed iframe only on request. Switching a running demo replaces that one frame. Stop removes it. The build extracts a static SVG from each reference for the poster, so previewing a scene starts no simulation.

[GitHub Pages](../.github/workflows/pages.yml) builds the site for pull requests and deploys relevant changes on `main` through the `github-pages` environment. After deployment, check the public page and its assets under the `/OpenEval/` project path. Keep the canonical URL, social cards, sitemap, robots file and 404 links in sync if that path changes.
