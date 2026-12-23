---
paths:
  - "src/shared/maps.ts"
  - "src/shared/mapSets.ts"
  - "src/shared/mapLayout.ts"
  - "src/shared/maps.json"
  - "src/shared/mapSets.json"
  - "src/shared/countries.json"
  - "src/shared/rw2/mapIndex.ts"
  - "src/main/mapLibrary.ts"
  - "src/main/bundledMaps.ts"
  - "src/main/mapTools.ts"
  - "src/main/storage/mapStore.ts"
  - "src/renderer/mapImages.ts"
  - "src/renderer/screens/MapLibrary.tsx"
  - "resources/maps/**"
  - "art/maps/**"
  - "tests/mapLibrary.test.ts"
  - "tests/mapSets.test.ts"
  - "tests/joinedMaps.test.ts"
---

# Official maps, joined maps and the Map Index

- `src/shared/rw2/mapIndex.ts` — reads RW_2's Map Index export (roads, water, buildings, fields, flat areas). It keeps every entry whole, so new fields and sections from the mod are stored without a schema change. An entry RW_2 wrote a `<null>` into (a faulty road) is skipped with a warning, never the whole file (`parseSqf` with `nil`). Flat sites are measured at radii each map's index states (15/25/40 m in older indexes, 5/8/12.5 m since RW_2 0.9.4): never hard-code them. `src/main/mapLibrary.ts` imports a file; `MapLibrary.tsx` is the screen.
- Official maps: Oscar Eight (`rtbf_oscar_eight`), Tien Giang (`rtbf_tien_giang`), U Minh Forest (`rtbf_u_minh_forest`), November Seven (`rtbf_november_seven`, no water) and the six Mo Cay maps (RTBF Mo Cay, needing RTBF Terrains Core: `rtbf_co_chien`, `rtbf_thanh_thoi`, `rtbf_an_dinh` in the south row, `rtbf_nhuan_phu_tan`, `rtbf_dinh_thuy`, `rtbf_ham_luong` in the north, west to east), listed in `src/shared/maps.json`; a map listed before RW_2 has scanned it is marked `awaitingIndex` until its index is in `resources/maps`. `resources/maps/<worldname>.txt` holds each map's RW_2 Map Index; the app loads these into the map library at start (`seedBundledMaps`) and never overwrites a map the user imported from their own file. A file whose size and time are those kept with the map (`source.stamp`) is not read again. The app shares one `MapTools` (`mapToolsFor`), so a terrain is held once; never make another. `art/maps/` holds the original 8552 px map sheets (about 95 MB each); `src/renderer/assets/maps/` holds the 4096 px copies the app shows, mapped by `src/renderer/mapImages.ts`, which also records where the terrain's edges sit inside each sheet image.
- **Joined maps** (`src/shared/mapSets.json`, `mapSets.ts`): maps that join edge to edge into one stretch of country, as tiles of a set (column west to east, row south to north, every tile one size). Each stays its own map; a campaign with two or more of a set's maps treats them as one world. The wizard offers the whole set as one choice (campaigns only). Every map keeps its own grid from 0000 0000, so a grid always goes with its map. The AI is told how they join (`joinedMapsView` in `mapLayout.ts`: geography only, so the enemy commander gets it too, as `theCountry`); a proposal names the map its grid is on (`ProposedChange.map`, "" for the job's map), and `checkProposal` refuses a map that is not the campaign's or does not join; `advanceWorld` reads any of them through `JOINED_MAP_TOOLS` (`runJoinedMapTool`, `AiService.joinedLookups`); `draftMission` and `setupCampaign` see what lies within 2 km across the map's edges (`acrossTheEdges`) and still place only on their own map. The Operations Map and the boards show the set as one stitched sheet (`setSheet` in `mapImages.ts`: built from the 4096 px sheets cut at the frame line, 1365 px a tile, north up); everything is drawn in the set's metres and kept on the map it lies on, a line or string on the map its first point is on, running past its edge if it crosses one (`reachOf`, accepted by `cleanStrokes` / `cleanString`; a single map clips it at its edge). The players' page may import `mapSets.ts`.
