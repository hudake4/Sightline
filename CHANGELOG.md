# Changelog

## [0.8.0](https://github.com/hudake4/Sightline/compare/v0.7.0...v0.8.0) (2026-12-06)


### Features

* give charts a text alternative and a table fallback ([#47](https://github.com/hudake4/Sightline/issues/47)) ([1eedc30](https://github.com/hudake4/Sightline/commit/1eedc30bbd4d1b7c9b47045af61ccb345f70ab1e))


### Bug Fixes

* **a11y:** say when a chart is not drawn, clearer histogram wording ([#47](https://github.com/hudake4/Sightline/issues/47)) ([c22d08a](https://github.com/hudake4/Sightline/commit/c22d08a0fa06a37d9fba323ff0ec494b6e396d94))
* Locate keeps the saved Excel header row ([#45](https://github.com/hudake4/Sightline/issues/45)) ([981d3ed](https://github.com/hudake4/Sightline/commit/981d3ed0427da363fbb4375bfbe789f60eac616d))
* remember the chosen Excel header row in workspaces ([#45](https://github.com/hudake4/Sightline/issues/45)) ([e40c49c](https://github.com/hudake4/Sightline/commit/e40c49c5449a9b5bbf4afd2964e15c8aa8cc3b92))

## [0.7.0](https://github.com/hudake4/Sightline/compare/v0.6.1...v0.7.0) (2026-12-06)


### Features

* **map:** keep pan and zoom on redraw, fill tall windows, show version in sidebar ([524e95d](https://github.com/hudake4/Sightline/commit/524e95d7d63eeeb837f211c99cf40752f7a5f384))
* **map:** keep pan and zoom when a map redraws ([d442ede](https://github.com/hudake4/Sightline/commit/d442edeaccdd417be5f661896564a41484e78186))

## [0.6.1](https://github.com/hudake4/Sightline/compare/v0.6.0...v0.6.1) (2026-12-06)


### Bug Fixes

* **map:** draw point maps with more than 3,000 locations ([d1f681c](https://github.com/hudake4/Sightline/commit/d1f681cfeb3246d77e94a8aeed60431fe9b964b0))
* **map:** draw point maps with more than 3,000 locations ([eb97307](https://github.com/hudake4/Sightline/commit/eb973078dc46be809d5e18fe15a4ada1deaa6f8d))

## [0.6.0](https://github.com/hudake4/Sightline/compare/v0.5.1...v0.6.0) (2026-12-05)


### Features

* accessible tab bar, chart picker and field shelves ([741d77c](https://github.com/hudake4/Sightline/commit/741d77ce17bc06b83ea30867c48e9eea2b9d22cc))
* contain render errors with error boundaries ([c9aeac8](https://github.com/hudake4/Sightline/commit/c9aeac85692119445675d6b275703d4577b3fcfc))
* data export, Data tab paging, query cancellation, error boundaries, a11y, CI tests and lint ([dfaadac](https://github.com/hudake4/Sightline/commit/dfaadacbab37d1ac71a377f0b74063e4b9b1152c))
* **data:** server-side paging, sorting and search for the Data tab ([d8cc7cb](https://github.com/hudake4/Sightline/commit/d8cc7cb3c43d220cbe5a06f4600390a3c351daa4))
* **data:** sortable, searchable, paged Data tab with resizable columns ([837e7b2](https://github.com/hudake4/Sightline/commit/837e7b2ecf5b84ace8f704d0a467d5c4eb6431b1))
* export chart results, filtered rows and findings to CSV and Excel ([ca7dc1e](https://github.com/hudake4/Sightline/commit/ca7dc1ea49361200837c8006bd74c5f608af2ce3))
* light/dark theme switch and customizable chart colors ([9c79742](https://github.com/hudake4/Sightline/commit/9c7974293d90784098e43b2f7528eb4c5230c828))
* light/dark theme switch and customizable chart colors ([f5e4ff9](https://github.com/hudake4/Sightline/commit/f5e4ff95da4fe5b17d82d16123d3e5a11378ddeb))
* make dialogs keyboard and screen-reader friendly ([bd3b8e0](https://github.com/hudake4/Sightline/commit/bd3b8e073b53555b2e3d67295a562e75f72c9716))
* **map:** US cities and territories on the map ([a7e003a](https://github.com/hudake4/Sightline/commit/a7e003a9c853825a36cd52a752815271f58adc30))
* **map:** US cities and territories on the map ([9d39fb4](https://github.com/hudake4/Sightline/commit/9d39fb40d689344a3f6121c34cd518fd00f7d191))


### Bug Fixes

* clear lint errors found after combining branches ([729def4](https://github.com/hudake4/Sightline/commit/729def4e23004837108c8dd0ec991c5a30de2752))
* clear trivial lint errors (BOM regex escape, regex spaces, unused expression) ([adb9a0e](https://github.com/hudake4/Sightline/commit/adb9a0eef46ea8a99b4b1408963cb9a95a11227f))


### Performance Improvements

* interrupt stale chart and drivers queries instead of queueing them ([514bf1c](https://github.com/hudake4/Sightline/commit/514bf1c21cfe01e2576d1a1fa1c1bcabc959d9ea))

## [0.5.1](https://github.com/hudake4/Sightline/compare/v0.5.0...v0.5.1) (2026-12-05)


### Bug Fixes

* **charts:** stop the US map stretching and keep Hawaii off the lower 48 ([79952de](https://github.com/hudake4/Sightline/commit/79952ded5ad047924b7269275d143d187bf01292))
* **charts:** stop the US map stretching and keep Hawaii off the lower 48 ([73553fb](https://github.com/hudake4/Sightline/commit/73553fb057b6cf0016bc403bf59260e3fc9dcb1b))
* **map:** clear a carried-over region field when latitude or longitude is chosen ([f4f1616](https://github.com/hudake4/Sightline/commit/f4f16164d74a4b48221a797d92b76090bb416054))
* **map:** clear a carried-over region field when latitude or longitude is chosen ([acec25e](https://github.com/hudake4/Sightline/commit/acec25ecc99bd6465cd577f1735a3eb5a9f97bfb))

## [0.5.0](https://github.com/hudake4/Sightline/compare/v0.4.0...v0.5.0) (2026-12-05)


### Features

* **charts:** KPI and radar charts ([33e09dc](https://github.com/hudake4/Sightline/commit/33e09dc09bb09637669509b7730c846d4953220f))
* **explore:** candlestick, parallel coordinates and scatter matrix charts ([94c52c1](https://github.com/hudake4/Sightline/commit/94c52c1e75be152cb5a41c7863ff685a143123f4))
* **explore:** field-well model and registries for extended chart types ([9e93342](https://github.com/hudake4/Sightline/commit/9e933422895e03da719456edebe1920aa710505d))
* **explore:** map chart (choropleth and point maps) ([73d98c6](https://github.com/hudake4/Sightline/commit/73d98c69d9378d70e87683628a983f88834bca07))
* **explore:** show all extended chart types, drop the preview gate, list new tests in README ([660083b](https://github.com/hudake4/Sightline/commit/660083b55b54f854d88848c95e8dc6f763ed1ce9))
* **explore:** sunburst and sankey charts ([f40be11](https://github.com/hudake4/Sightline/commit/f40be1162b8981132880e1fa701dd5b936ee7bf5))


### Bug Fixes

* **charts:** keep the map scope under filters, harden wells and region matching, note undrawn rows ([555adbd](https://github.com/hudake4/Sightline/commit/555adbdb18a45e88c755ce51d152d45e58282245))

## [0.4.0](https://github.com/hudake4/Sightline/compare/v0.3.0...v0.4.0) (2026-12-05)


### Features

* **explore:** add bubble and density chart types ([14304a1](https://github.com/hudake4/Sightline/commit/14304a129bf8a7536775bf98e0f0af760201635d))
* **explore:** add bubble and density chart types ([69568c8](https://github.com/hudake4/Sightline/commit/69568c8fe1caaac1d4c051e6a2e448f43f7dfe40))
* **explore:** add calendar heatmap chart ([1a6f6e6](https://github.com/hudake4/Sightline/commit/1a6f6e6be38048485a039c52860b9853b0d720dc))
* **explore:** add calendar heatmap chart ([53bd875](https://github.com/hudake4/Sightline/commit/53bd875ca3286e0f77c5dccd4875df540a9d3573))
* **explore:** add waterfall and funnel chart types ([c492054](https://github.com/hudake4/Sightline/commit/c49205453935b095363456b85bba651f531a28a3))
* **explore:** add waterfall and funnel chart types ([fdb2eca](https://github.com/hudake4/Sightline/commit/fdb2eca87831b47786b3cf0d0f582872875aa68f))
* more robust, more detailed Insights tab ([be8adca](https://github.com/hudake4/Sightline/commit/be8adcacd09661737071ea1cf7389f5eec89c8ee))

## [0.3.0](https://github.com/hudake4/Sightline/compare/v0.2.1...v0.3.0) (2026-12-02)


### Features

* automatic numeric codes for text columns ([224b3c4](https://github.com/hudake4/Sightline/commit/224b3c48118abb97953f0dc3e69a2d0d6aa095eb))
* automatic numeric codes for text columns ([d387120](https://github.com/hudake4/Sightline/commit/d387120cbdbe7ef255100a584fa669ffef7a2226))


### Bug Fixes

* readable dropdown lists in dark mode ([256943b](https://github.com/hudake4/Sightline/commit/256943b7bb43822fbdf22039ed6a6571854a636f))

## [0.2.1](https://github.com/hudake4/Sightline/compare/v0.2.0...v0.2.1) (2026-12-01)


### Bug Fixes

* isolate capture scripts from the real profile ([591ab1b](https://github.com/hudake4/Sightline/commit/591ab1b6a996507ee7bff538640ed581164d18b1)), closes [#20](https://github.com/hudake4/Sightline/issues/20)

## [0.2.0](https://github.com/hudake4/Sightline/compare/v0.1.0...v0.2.0) (2026-12-01)


### Features

* calculated fields ([0f7db23](https://github.com/hudake4/Sightline/commit/0f7db23da73914e014bbec82c7b9c7f4d7f026cb)), closes [#3](https://github.com/hudake4/Sightline/issues/3)
* dashboard filters shared across charts ([db1059b](https://github.com/hudake4/Sightline/commit/db1059b8bea43e535c930e7b804cb5d3659822f4)), closes [#6](https://github.com/hudake4/Sightline/issues/6)
* dashboard layout editing ([a21c723](https://github.com/hudake4/Sightline/commit/a21c723490d8573ea78d8bcf3387ea6ded75676e)), closes [#5](https://github.com/hudake4/Sightline/issues/5)
* import any sheet of an Excel workbook ([7f6725f](https://github.com/hudake4/Sightline/commit/7f6725fbd9cd6a8dcd47738de38b1c9e316961be)), closes [#7](https://github.com/hudake4/Sightline/issues/7)
* join datasets across files ([d4ad3d4](https://github.com/hudake4/Sightline/commit/d4ad3d4da8dcbc1a869ec647ff6d4fd0667409b5)), closes [#2](https://github.com/hudake4/Sightline/issues/2)
* package Sightline as a Windows installer ([2f777a4](https://github.com/hudake4/Sightline/commit/2f777a4424d923ba96d9d410b8cc96a02544d8f7)), closes [#8](https://github.com/hudake4/Sightline/issues/8)
* save and open workspaces ([9c2785d](https://github.com/hudake4/Sightline/commit/9c2785ddad841b7b004c7f65e1265b44ac63a9ef)), closes [#4](https://github.com/hudake4/Sightline/issues/4)
