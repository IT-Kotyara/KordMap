Edited and maintained by Metadvij community.

# Acknowledgements and Licensing

* The vector map assets (SVGs) used in this project were created by [Shebuka](https://github.com/the-hideout/tarkov-dev-svg-maps/). 
* These assets are licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/). 

## Seasons and point submissions

The site opens on the season selector with **Kord Breach** selected by default. **UNTAR** uses the Kord Breach background image as a fallback and applies UN peacekeeping-inspired blue styling. Editors can sign in on the season selector and create additional seasons.

Visitors can right-click a map location and choose **Предложить точку здесь**, or use the submission button below the credits in the left menu and then select a map location. Submissions are stored for editor review and are not added to the live map automatically.

Season point data is stored in `data/seasons/<season>/<map>-points.json`; submissions are stored separately in `data/submissions/<season>/<map>-submissions.json`. Set the `EDITOR_PASSWORD` environment variable before starting the server to configure the editor password.
