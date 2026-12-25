# mapslab

Pick a square on the map and print it in color: mountains, glaciers, forest, houses, streets and water.

![Zermatt and the Matterhorn, 20 km wide](docs/zermatt.jpg)

The model is built in your browser, without an account. Only the map requests leave your computer: tiles from OpenFreeMap and Mapterhorn, place searches to Nominatim or, if it does not answer, Photon. With detailed buildings on, building shapes come from swisstopo, 3DBAG and/or Overture Maps (hosted by Amazon). These services see your IP address and the area you look at. In the Alps, wide maps also load land cover from the site that hosts the app, which shows it the region. Place searches are kept in your browser; the app forgets those older than a week, or all of them at the press of a button. The page address holds your settings and the place, and so does the 3MF unless you turn the label off. The code is in the public domain.

| Innsbruck, 2 km | Manhattan, 2 km | Mittenwald, 700 m |
|---|---|---|
| ![Innsbruck with the river Inn and the railway station](docs/innsbruck.jpg) | ![Midtown Manhattan](docs/manhattan.jpg) | ![Mittenwald with pitched roofs](docs/mittenwald.jpg) |

## Print a place

You need [Node.js](https://nodejs.org) 22.18 or newer (an even-numbered release: 22, 24, 26).

```
npm install
npm run dev
```

![Choosing the area](docs/map.jpg)

1. **Find a place** and drag the frame over it. It covers 300 m to 100 km.
2. **Set the size** in millimeters, square or rectangular. Check that it fits your bed, see [Print bed sizes](#print-bed-sizes).
3. **Pick a color per layer.** Layers with the same color become one part, so four filaments are enough if you double up. Water lies 0.4 mm below the ground, streets and railways 0.2 mm above it. In a single color both are doubled. Sloping roofs are tile red and flat ones gray. Each has its own switch and color, and looks like the building when switched off. From about 1:40,000 on, houses are too small to show where a town is, so Towns colors built-up land and Terrain keeps the bare ground and the sides.
4. **Build and download.** You get one 3MF with the colors in it, for filament, resin and full color inkjet printers alike. See [Printers and slicers](#printers-and-slicers).

The front wall carries the name, coordinates and scale, and if you like the lowest and highest point above sea level, in meters or feet. Raise the letters, engrave them, or turn them off.

Start small. A 60 mm tile shows how your colors and streets come out before you commit to a full bed.

## Printers and slicers

There are two levels of detail. **Standard** has all that a filament printer with a 0.2 mm nozzle can print. **Fine** is for full-color and resin printers. Its terrain has a point every 0.2 mm on models up to 205 mm, against 0.4 mm in Standard. Both keep buildings down to 0.2 mm, and streets are at least 0.5 mm wide so that they stay visible. Phones and tablets always build Standard, because they stop pages that need more memory.

Each color is one closed mesh, and none of them overlap. Roof colors are the exception: they are painted on the surface of the buildings, and the slicer decides how deep they go. The file stores the colors as the [3MF materials extension](https://github.com/3MFConsortium/spec_materials) defines them.

| Software | What to expect |
|---|---|
| Bambu Studio 2.8.2 | Offers to match the colors to your filaments. Tested from the command line: every color gets its own filament |
| OrcaSlicer | Gives each color its own filament slot. Set the filament colors yourself. Untested |
| PrusaSlicer 2.9.1 | Ignores colors in a 3MF. Answer Yes when it asks whether to load a single object with multiple parts. The parts then get filaments 1, 2, 3 and so on, in the order the app lists them. Tested from the command line: it finds every part, and all are closed |
| Resin | Pick One color. The model is then a single closed solid |
| Full color inkjet and print services | JLC3DP reads the colors and quotes its full color resin (WJP). Nothing printed yet |

## Print bed sizes

The largest squares that fit, in mm. With several colors, this leaves room for the prime tower.

| Printer | Several colors | One color |
|---|---|---|
| Bambu Lab P1S, X1 | 208 | 234 |
| Bambu Lab A1 | 208 | 250 |
| Bambu Lab A1 mini | 132 | 174 |
| Bambu Lab H2D | 264 | 306 |
| Prusa MK4 | 202 | 204 |

## Limits

- Buildings disappear above roughly 20 to 30 km, because the map leaves them out at that range.
- Many buildings have no height in OpenStreetMap. They get 5 m.
- Detailed buildings work up to 3 km. Switzerland and the Netherlands have surveyed roofs. Elsewhere the shapes come from volunteers, so landmarks are often detailed and ordinary houses are not.
- Bridges get a deck from bank to bank. Arches, cables and towers show only where someone has mapped them as buildings.
- Pitched roofs are guessed from the outline of small houses. They appear on maps up to about 4 km, where they are tall enough to see.
- Detail costs time. A city of 2 km builds in 10 to 20 seconds. A center full of surveyed houses, such as Amsterdam, takes about twice as long and gives a file of 20 to 30 MB.
- Satellite land cover fills blank spots only in the Alps (5 to 17° E, 43 to 48° N), on maps wider than about 4 km.

## How it works

| Step | Code |
|---|---|
| Load map, terrain and land cover | `src/sources` |
| Split the ground into areas that never overlap | `src/core/layers.ts` |
| Turn them into closed solids with [Manifold](https://github.com/elalish/manifold) | `src/core/solids.ts` |
| Build surveyed city blocks side by side in workers | `src/core/blocks.ts`, `src/core/crew.ts` |
| Build step by step on phones, which have little memory | `src/core/pipeline.ts`, `src/ui/worker.ts` |
| Paint the roofs | `src/core/paint.ts` |
| Write the 3MF | `src/core/3mf` |

Apart from the worker file, `src/core` has no browser code, so it also runs in Node.

| Command | |
|---|---|
| `npm test` | Unit tests and real places. Needs internet the first time |
| `npm run check` | Type check |
| `npm run build` | Builds the app into `dist` and the landing page into `dist/start` |
| `npm run test:e2e` | Full flow in headless Chrome, with `npm run dev` running |
| `npm run test:noise` | Checks that browser privacy noise cannot distort the terrain, with `npm run dev` running |
| `npm run test:slicers` | Opens test files in the installed Bambu Studio and PrusaSlicer (macOS) |

Scripts in `scripts/` refresh the land cover and the pictures above.

## License

The original source code is released under the [Unlicense](LICENSE): do what you want with it. Libraries and the Noto Sans font keep their own licenses, collected in `THIRD_PARTY_NOTICES.txt` in every build.

The Unlicense does not cover third-party data or the sample models, renders and screenshots checked into `public/landcover/`, `site/public/models/`, `site/src/img/` and `docs/`. Map data belongs to its makers. Keep these credits when you share a model:

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), through [OpenFreeMap](https://openfreemap.org) and © [OpenMapTiles](https://openmaptiles.org)
- Buildings in Switzerland: ©swisstopo, [swissBUILDINGS3D](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta), simplified
- Buildings in the Netherlands: © [3DBAG](https://docs.3dbag.nl/en/copyright/) by tudelft3d and 3DGI, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), simplified
- Building parts elsewhere: © OpenStreetMap contributors, [Overture Maps Foundation and its sources](https://docs.overturemaps.org/attribution/) (ODbL), simplified
- Terrain: [© Mapterhorn and its sources](https://mapterhorn.com/attribution)
- Land cover in the Alps: © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [reduced and regrouped](public/landcover/LICENSE.txt)

If you host a busy public copy, set `VITE_NOMINATIM_URL` at build time to your own geocoder or caching proxy: OpenStreetMap's public Nominatim server allows at most one request per second across an entire app. Typed searches are all that goes there, and Photon stands in only without a geocoder of your own. The building data comes from public servers too: swisstopo has [fair-use limits](https://www.geo.admin.ch/en/general-terms-of-use-fsdi/), and Overture says its [ready-made tiles](https://docs.overturemaps.org/examples/overture-tiles/) are not designed as a production basemap. If a source does not answer, the app builds plain blocks.
