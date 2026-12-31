Edited and maintained by Metadvij community.

# Acknowledgements and Licensing

* The vector map assets (SVGs) used in this project were created by [Shebuka](https://github.com/the-hideout/tarkov-dev-svg-maps/). 
* These assets are licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/). 

## Seasons and point submissions

The site opens on the season selector with **UNTAR Control** selected by default. It uses its own season-selection background and UN peacekeeping-inspired blue styling after entering the map selector. On desktop, the season and map selectors adapt their sizing and grid to keep their controls visible within the viewport. Open the editor login on desktop with **Shift + Backspace**; editor login is not shown on mobile.

Visitors can right-click a map location and choose **Предложить точку здесь**, or use the centered submission button at the top of the left menu footer and then select a map location. Submissions can include an optional nickname and are stored for editor review; they are not added to the live map automatically.

Editors can open **Предложения** in the map sidebar to toggle original and suggested map points independently. Click a suggested point to open its details in the point viewer, add it to the original map points, or delete it. When approving a submission with a nickname, editors can choose to publish it without the nickname. Suggested locations use the same markers as original points, with a question mark and subtle white glow. The submission form uses the map's document icon set.

Season point data is stored in `data/seasons/<season>/<map>-points.json`; submissions are stored separately in `data/submissions/<season>/<map>-submissions.json`. Set the `EDITOR_PASSWORD` environment variable before starting the server to configure the editor password.

## Serving map data

Run `npm ci`, set `EDITOR_PASSWORD`, then run `npm start` with the Node version in `.nvmrc`. Use one server process per writable data directory. A single worker handles JSON indexing and serializes file mutations within that process. The files on disk and the default `GET /api/points?season=…&map=…` response remain self-contained.

- The selector uses `GET /api/map-previews?season=…` for counts and distinct icons across the bundled maps.
- Visitor maps add `view=markers` to the points request. Supported inline raster images become content-addressed URLs. Opening a point reads just that reference from the original file. Editors use the full response for saves and exports.
- The first read indexes the season's files. Later reads check file metadata, so saves, approvals and manual replacements refresh the affected views. No migration or separate cache service is needed.

Run `npm test` for isolated HTTP and cache tests. See [performance measurements](bench/README.md) to reproduce the load and browser comparisons.
