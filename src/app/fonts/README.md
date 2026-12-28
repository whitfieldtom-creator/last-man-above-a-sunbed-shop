# Fonts

The site's fonts are stored here (latin subset, woff2) and loaded with `next/font/local` in `../layout.tsx`.
They used to be fetched from Google Fonts while the site was being built, which made deployments fail
whenever Google's servers didn't answer (a failed build leaves the old version running, but blocks the update).

| Font | Used for | Files | Source |
|---|---|---|---|
| Teko | headings | 500, 600, 700 | `@fontsource/teko` 6.0.0 |
| IBM Plex Sans | body text | 400, 500, 600 | `@fontsource/ibm-plex-sans` 6.0.1 |
| IBM Plex Mono | labels, tables, ticker | 400, 500 | `@fontsource/ibm-plex-mono` 6.0.1 |
| Bangers | the BIG MONEY BONUS GAME banner only | 400 | `@fontsource/bangers` 6.0.1 |

All four are licensed under the SIL Open Font License 1.1, which allows bundling them with a site; the licence
texts are in `licenses/`. To add a weight, copy the matching `<name>-latin-<weight>-normal.woff2` from the
Fontsource package (`npm pack @fontsource/<name>`) and list it in `../layout.tsx`.
