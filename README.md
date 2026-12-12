# Field Atlas

A browser-based world atlas for desktop and mobile, drawn like an 18th-century engraved map. The whole world fits on one sheet; zooming in brings out provinces, finer coastlines, rivers, lakes and towns. Search for any country, state, city, lake or river, or use Practice to find a country on the map.

## Local development

Run `python -m http.server 8765` in this directory and open `http://localhost:8765/`. All map assets are served from this repository, and there is no build step.

Add `?debug` to the address to show the frame rate, tile counts and, when the animated sea can't start, the reason.

## How the map is drawn

- `atlas.js` runs the page: camera, labels, selection, practice mode and loading.
- `printer.js` prints the map into 384px tiles at half-octave zoom steps. `printer-worker.js` runs it in a Web Worker, so panning never waits for printing.
- `sea.js` draws the water in WebGL: engraved swell lines and slow ripples along the coasts, from a distance field the worker computes. Without WebGL the page falls back to a painted sea.
- `paper-motion.js` and `art.js` make the paper effects: crumpling, the unrolling profile scroll, folds, the compass roses and ships.
- Country detail (10m coastlines, provinces and cities) lives in `assets/detail/<country>.json` and is only fetched when you zoom toward that country.
- `assets/places.json` is the search gazetteer: country names and aliases, plus Natural Earth's cities, states and provinces, lakes and rivers. It loads the first time you type in the search box.
- Tuvalu is added to `assets/countries.json` from Natural Earth's 1:10m countries, since world-atlas at 1:50m leaves it out. Small island nations are marked with a ring when zoomed out.

## GitHub Pages

Publish the repository on GitHub. Under Settings → Pages, select **Deploy from a branch**, then **main** and **/(root)**. Changes pushed to main will appear at the project Pages URL. Open that URL in iPhone Safari and choose **Share → Add to Home Screen → Open as Web App → Add**.

## Map sources

Country boundaries come from world-atlas 2.0.2, derived from Natural Earth. Country label positions and populated places come from Natural Earth 5.1.2 at 1:50m. The zoomed-in detail uses Natural Earth's 1:10m admin-0 countries, admin-1 states and provinces, populated places, rivers and lakes. Natural Earth is in the public domain. The IM Fell typefaces in `assets/fonts` are by Igino Marini and are licensed under the SIL Open Font License. State boundaries come from us-atlas 3.0.1, derived from the U.S. Census Bureau. D3 7.9.0 and topojson-client 3.1.0 are bundled with their licenses in assets.

## Country profiles and map artwork

Country profiles bundle a snapshot of Wikidata government, officeholder, and inception statements retrieved on December 11, 2026. Leadership records exclude ended terms and future appointments where Wikidata supplies those qualifiers. Political facts can change after retrieval. Each expanded profile links to its source. Formation labels identify a specific constitutional or independence milestone where supplied. Other dates are identified as Wikidata inception dates.

Capital names use [mledoze/countries](https://github.com/mledoze/countries), distributed under the [Open Database License](assets/country-data-license.txt). Other cities are selected from the [GeoNames cities15000 dataset](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Flag artwork is from [flag-icons](https://github.com/lipis/flag-icons), under the [MIT license](assets/flags/LICENSE). Terrain shading uses the elevation texture distributed with [WebGL Earth](https://github.com/turban/webgl-earth/blob/master/images/elev_bump_4k.jpg). Paper grain and folds are generated locally.
Expanding a profile checks Wikidata for updated political records. Offline or slow connections use the dated snapshot. Supplementary flags for Somaliland and Northern Cyprus come from Wikimedia Commons.
