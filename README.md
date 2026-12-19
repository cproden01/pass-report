# Pass Report

Road conditions and weather for mountain passes (Willamette Pass, Hoodoo / Santiam Pass, Snoqualmie Pass, Mt Hood) and any place you search, in one page that works on a phone and a computer.

## Where the data comes from

| What | Source | How |
|---|---|---|
| Oregon pass reports, chain rules, roadside snow, road sensors, cameras | ODOT TripCheck pass pages | Copied every ~15 min by the GitHub Action into `site/data/oregon-passes.json` (TripCheck doesn't allow browsers on other sites to read it directly) |
| Washington pass reports, alerts, closures, cameras | WSDOT ArcGIS travel services | Live, from the browser |
| British Columbia road events | DriveBC Open511 | Live |
| Alerts, forecast, forecaster discussion (US) | National Weather Service (api.weather.gov) | Live |
| Snowfall from 4 models, freezing level, current estimate | Open-Meteo (GFS, ECMWF, GEM, ICON) | Live |
| Avalanche danger | avalanche.org (US), Avalanche Canada | Live |
| OpenSnow, ski area reports | Links only (no public API) | — |

Everywhere else, weather and model comparison still work; road info falls back to links to that state's or province's 511 site.

## Run locally

```bash
node scripts/fetch-oregon.mjs
python3 -m http.server -d site 8000
```

## Hosting

GitHub Pages, published by `.github/workflows/deploy.yml` on every push and every 15 minutes. In the repo's Settings → Pages, set Source to "GitHub Actions". GitHub pauses scheduled workflows after 60 days without commits to the repo; re-enable it in the Actions tab if the Oregon data goes stale.
