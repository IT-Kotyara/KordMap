Edited and maintained by Metadvij community.

# Acknowledgements and Licensing

* The vector map assets (SVGs) used in this project were created by [Shebuka](https://github.com/the-hideout/tarkov-dev-svg-maps/). 
* These assets are licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/). 

## Seasons and point submissions

The site opens on the season selector with **Kord Breach** selected by default. **UNTAR** is displayed as **UNTAR Control**, with its own season-selection background and UN peacekeeping-inspired blue styling applied after entering the map selector. On desktop, the season and map selectors adapt their sizing and grid to keep their controls visible within the viewport. Open the editor login on desktop with **Shift + Backspace**; editor login is not shown on mobile.

Visitors can right-click a map location and choose **Предложить точку здесь**, or use the centered submission button at the top of the left menu footer and then select a map location. Submissions can include an optional nickname and are stored for editor review; they are not added to the live map automatically.

Editors can open **Предложения** in the map sidebar to toggle original and suggested map points independently. Click a suggested point to open its details in the point viewer, add it to the original map points, or delete it. When approving a submission with a nickname, editors can choose to publish it without the nickname. Suggested locations use the same markers as original points, with a question mark and subtle white glow. The submission form uses the map's document icon set.

Season point data is stored in `data/seasons/<season>/<map>-points.json`; submissions are stored separately in `data/submissions/<season>/<map>-submissions.json`. Set the `EDITOR_PASSWORD` environment variable before starting the server to configure the editor password.
