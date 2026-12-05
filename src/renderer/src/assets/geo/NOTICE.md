# Map boundaries: source and licence

`world.json` and `us-states.json` (and the gazetteer in `src/shared/geo/regions.ts`) are derived from
**Natural Earth** vector data, 1:50m scale, version 5.1.2:

- `ne_50m_admin_0_countries`: countries and territories (Antarctica is left out)
- `ne_50m_admin_1_states_provinces_lakes`: the 50 US states and the District of Columbia
- the five inhabited US territories (Puerto Rico, US Virgin Islands, Guam, Northern Mariana Islands, American Samoa) come from the countries file and are added to `us-states.json`

Source: <https://www.naturalearthdata.com/>, files taken from <https://github.com/nvkelso/natural-earth-vector>
(tag `v5.1.2`, `geojson/`).

**Licence: public domain.** Natural Earth's terms of use: "All versions of Natural Earth raster + vector map data
found on this website are in the public domain. You may use the maps in any manner, including modifying the content
and design, electronic dissemination, and offset printing." (<https://www.naturalearthdata.com/about/terms-of-use/>).
No attribution is required; this note records the source anyway.

## Changes made

`scripts/make-geo.mts` produced these files. It:

- simplifies every ring (Douglas-Peucker, 0.1° for the world map and 0.02° for US states), rounds coordinates to 0.01°,
  drops islands that collapse, and keeps at least one polygon per feature
- moves Alaska's western Aleutians from east of 180° to below -180°, so the state draws in one piece
- keeps only a `name` property per feature, and writes the names and codes that match each feature to the gazetteer

Boundaries are shown as Natural Earth draws them, including its treatment of disputed areas. To update them, download
the two files above into an empty folder and run the script (its header has the command).
