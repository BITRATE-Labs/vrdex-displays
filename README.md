# VRDex world displays

[Orbit’s display directory](https://bitrate-labs.github.io/vrdex-displays/orbit-spawn/display.json) lists clubs that share a schedule, posters or both on GitHub Pages. In an Orbit build with the display controls, hosts choose a club and event under **World Settings**. Guests see set times in their local time. The club’s posters stay in place when the host switches events.

The world can use this address with VRChat’s default settings. See VRChat’s lists for [text](https://creators.vrchat.com/worlds/udon/string-loading/#trusted-urls) and [images](https://creators.vrchat.com/worlds/udon/image-loading/).

## How updates arrive

Organizers manage sharing in **Integrations → World displays** on VRDex. Schedule and poster sharing are separate. Only enable poster sharing for artwork you can redistribute publicly. A club can publish one featured poster and up to twelve smaller prints. The small prints share a single PNG. Empty positions stay empty.

The publisher reads only [VRDex’s approved export](https://vrdex.net/api/v0/world-displays/orbit-spawn/pages/display.json). Each export has a directory, optional schedule JSON and up to two PNGs per club. The publisher checks consent headers, a common release ID, file hashes, image formats and print positions. It reads the directory again before staging a replacement site. Images go into the Pages deployment artifact. Git history contains the publisher and its tests.

The [workflow](https://github.com/BITRATE-Labs/vrdex-displays/actions/workflows/pages.yml) requests a check every ten minutes. [GitHub can delay or drop scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Check the latest successful run when timing matters. A removal takes effect with the next successful publication. The Pages cache and each guest’s next in-world refresh add delay. Public copies can outlive removal.

## Operations

Use GitHub Pages with GitHub Actions on `main`. Set the repository variable `PUBLIC_EXPORT_ENABLED` to `true` to publish approved files. Run **Publish approved world displays** to refresh immediately or send the `world-display-updated` repository event. Both use the same fixed source. Scheduled runs skip an unchanged site.

To withdraw the whole display, clear the variable and run the workflow. For a single club, change the sharing settings on VRDex and refresh the workflow. Check the deployed directory and the previous file URLs. A failed deployment can leave the previous site online. GitHub can pause scheduled runs after [60 days without repository activity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

If an image still fails verification after retries, the publisher withholds both images for that club and keeps independently verified schedules. If the approved directory or schedule cannot be verified, the publisher prepares an empty directory. The workflow reports either failure after deployment. Check the prepare job, correct the source and run it again.

With Node 24, run `node --test pages/publish.test.mjs` offline. Running `node pages/publish.mjs` in a fresh checkout writes the display to `_site`. By default that directory has an empty club list.
