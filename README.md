# open3Dmap

Pick a square on the map and print it in color: terrain, houses, water, streets, forest, meadows, rock and glaciers.

Everything runs in your browser. There is no server and no account.

## Use it

```
npm install
npm run dev
```

1. Find a place and drag the frame over it.
2. Choose your printer. The model is sized to what that printer can really reach: keep-out zones, the area shared by both nozzles, and space for the prime tower are already taken off.
3. Pick a color for each layer, or switch to one color and get relief instead.
4. Build the model, then download the 3MF and open it in your slicer.

The front wall carries the place name, coordinates and scale in letters you can raise, engrave or set flush. You can change the name and the letter color, or turn it off.

Each layer is its own part. Layers with the same color share a filament slot, and the app lists the slots before you download. Filament colors are not stored in the file, so set them in the slicer. If the prime tower touches the model there, drag the tower into the free corner.

## Slicer support

| Slicer | Tested |
|---|---|
| PrusaSlicer 2.9.1 | Slices from the command line, all filaments used |
| Bambu Studio 2.8.2 | Slices from the command line with P1S settings, all filaments used |
| OrcaSlicer 2.3.2-rc2 | Not yet. Its command line crashes on every file, so it needs a check in the app window |

Mixed nozzle sizes are experimental. You can give each layer its own nozzle and the detail adapts to it, but the 3MF does not tell the slicer which nozzle to use.

## Develop

| Command | What it does |
|---|---|
| `npm test` | Unit tests and three real places (needs internet the first time) |
| `npm run check` | Type check |
| `npm run test:e2e` | Full flow in headless Chrome; needs `npm run dev` running |
| `npm run test:noise` | Checks that browser privacy noise cannot corrupt the terrain; needs `npm run dev` running |
| `npm run test:slicers` | Slices test files with the installed slicers (macOS) |
| `node scripts/import-printers.ts` | Refreshes `printers.json` from installed slicers (macOS) |

`src/core` has no browser code, so the same geometry can run on a server.

## Data and license

The code is in the public domain ([Unlicense](LICENSE)). The lettering uses Noto Sans (Open Font License). Libraries keep their own licenses, listed in `THIRD_PARTY_NOTICES.txt` in each build.

The map data is not ours to give away. Keep these credits when you share a model:

- © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright), through OpenFreeMap and OpenMapTiles
- Terrain from Mapterhorn, [sources and licenses](https://mapterhorn.com/attribution)
