# VRDex world displays

[Orbit’s display directory](https://bitrate-labs.github.io/vrdex-displays/orbit-spawn/display.json) lists the connected clubs. In an Orbit build with the display controls, hosts choose a club and event under **World Settings**. Each guest downloads the club’s schedule and sees the lineup in their local time. The schedule works even when the club has no posters.

The world can use this address with VRChat’s default settings. See VRChat’s lists for [text](https://creators.vrchat.com/worlds/udon/string-loading/#trusted-urls) and [images](https://creators.vrchat.com/worlds/udon/image-loading/).

## How updates arrive

VRDex decides what can be republished. This repository reads only its [approved public export](https://vrdex.net/api/v0/world-displays/orbit-spawn/pages/display.json). A GitHub Actions workflow checks for changes every ten minutes. GitHub can delay a run. Publication, caching and the world’s next refresh add time before guests see an edit.

Each release contains one directory and one JSON file per available club schedule. The initial release covers published schedules only. Artwork needs separate approval. The publisher verifies the release, club, event and file checksums before replacing the site. An edit during publication triggers a fresh read. A removed event disappears from the next successful release. Caches can retain earlier versions, so only material approved for public redistribution belongs here.

## Operations

Use GitHub Pages with GitHub Actions on `main`. Set the repository variable `PUBLIC_EXPORT_ENABLED` to `true` to publish approved files. Run **Publish approved world displays** to refresh immediately or send the `world-display-updated` repository event. Both use the same fixed source. Scheduled runs skip an unchanged site.

To withdraw the display, clear the variable and run the workflow. If verification fails, the workflow prepares an empty directory and reports the failure. Check the deployed URL as a failed deployment can leave the previous site online. GitHub can pause scheduled runs after [60 days without repository activity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

With Node 24, run `node --test pages/publish.test.mjs` offline. Running `node pages/publish.mjs` in a fresh checkout writes the display to `_site`. By default that directory has an empty club list.
