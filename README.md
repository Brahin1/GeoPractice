# Field Atlas

A browser-based world atlas for desktop and mobile. Search for countries, zoom to see U.S. state boundaries and cities, or use Practice to find a country on the map.

## Local development

Run `python -m http.server 8765` in this directory and open `http://localhost:8765/`. All map assets are served from this repository.

## GitHub Pages

Publish the repository on GitHub. Under Settings → Pages, select **Deploy from a branch**, then **main** and **/(root)**. Changes pushed to main will appear at the project Pages URL. Open that URL in iPhone Safari and choose **Share → Add to Home Screen → Open as Web App → Add**.

## Map sources

Country boundaries come from world-atlas 2.0.2, derived from Natural Earth. Country label positions and populated places come from Natural Earth 5.1.2 at 1:50m. State boundaries come from us-atlas 3.0.1, derived from the U.S. Census Bureau. D3 7.9.0 and topojson-client 3.1.0 are bundled with their licenses in assets.

## Country profiles and map artwork

Country profiles bundle a snapshot of Wikidata government, officeholder, and inception statements retrieved on December 11, 2026. Leadership records exclude ended terms and future appointments where Wikidata supplies those qualifiers. Political facts can change after retrieval. Each expanded profile links to its source. Formation labels identify a specific constitutional or independence milestone where supplied. Other dates are identified as Wikidata inception dates.

Capital names use [mledoze/countries](https://github.com/mledoze/countries), distributed under the [Open Database License](assets/country-data-license.txt). Other cities are selected from the [GeoNames cities15000 dataset](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Flag artwork is from [flag-icons](https://github.com/lipis/flag-icons), under the [MIT license](assets/flags/LICENSE). Terrain shading uses the elevation texture distributed with [WebGL Earth](https://github.com/turban/webgl-earth/blob/master/images/elev_bump_4k.jpg). Paper grain and folds are generated locally.
Expanding a profile checks Wikidata for updated political records. Offline or slow connections use the dated snapshot. Supplementary flags for Somaliland and Northern Cyprus come from Wikimedia Commons.
