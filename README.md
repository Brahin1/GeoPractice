# Field Atlas

A browser-based world atlas for desktop and mobile. Search for countries, zoom to see U.S. state boundaries and cities, or use Practice to find a country on the map.

## Local development

Run `python -m http.server 8765` in this directory and open `http://localhost:8765/`. All map assets are served from this repository.

## GitHub Pages

Publish the repository on GitHub. Under Settings → Pages, select **Deploy from a branch**, then **main** and **/(root)**. Changes pushed to main will appear at the project Pages URL. Open that URL in iPhone Safari and choose **Share → Add to Home Screen → Open as Web App → Add**.

## Map sources

Country boundaries come from world-atlas 2.0.2, derived from Natural Earth. Country label positions and populated places come from Natural Earth 5.1.2 at 1:50m. State boundaries come from us-atlas 3.0.1, derived from the U.S. Census Bureau. D3 7.9.0 and topojson-client 3.1.0 are bundled with their licenses in assets.
