# 3D Kitchen Flight: asset credits

Every image asset in this folder is **CC0 (public domain)** from [Poly Haven](https://polyhaven.com/license).
No attribution is required; we credit the authors anyway. If these help you, consider
[supporting Poly Haven](https://www.patreon.com/polyhaven/overview).

| File(s) | Asset | Author(s) | Source |
| --- | --- | --- | --- |
| `env/lebombo_512.exr` | Lebombo (interior HDRI) | Greg Zaal | https://polyhaven.com/a/lebombo |
| `tex/interior_tiles_*` | Interior Tiles (floor) | Charlotte Baglioni | https://polyhaven.com/a/interior_tiles |
| `tex/long_white_tiles_*` | Long White Tiles (splashback) | Jenelle van Heerden, Sergej Majboroda | https://polyhaven.com/a/long_white_tiles |
| `tex/oak_veneer_01_*` | Oak Veneer 01 (worktop, window sill) | Jenelle van Heerden | https://polyhaven.com/a/oak_veneer_01 |
| `tex/wood_table_001_*` | Wood Table 001 (dining table, bread board) | Dimitrios Savva, Rico Cilliers | https://polyhaven.com/a/wood_table_001 |
| `tex/painted_plaster_wall_*` | Painted Plaster Wall (walls, ceiling, cabinet relief) | Amal Kumar | https://polyhaven.com/a/painted_plaster_wall |

How they were prepared:

- Textures: the 1K JPG maps, re-encoded to WebP (colour and normal at 1024 px, AO/roughness/metal "ARM" at 512 px).
  Copies were taken from the CC0 mirror at https://github.com/zuujis-cc0 and checked against its SHA-256 manifest.
- HDRI: the 512 x 256 DWAB-compressed EXR of Lebombo shipped in the `@pmndrs/assets` npm package (`hdri/apartment.exr`).

To swap in a different look, drop another Poly Haven set in `tex/` with the same `_diff` / `_nor` / `_arm` names
and point `src/app3d/look.ts` at it.
