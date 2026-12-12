# MakeHuman core skin: young_asian_male

## Actual files

- `young_lightskinned_male_diffuse3.png`: original, unchanged 2048 × 2048 color atlas, 3,593,099 bytes. This is a color texture, not a complete PBR texture set.
- `young_asian_male.mhmat`: original MakeHuman material, naming that exact diffuse file. Its header explicitly releases the asset under CC0 in September 2020.
- `young_asian_male.thumb`: original preview from the same official package.
- `SOURCE.json`: exact archive source, entry paths, byte sizes, ZIP CRC32 and local SHA256 checksums.
- `LICENSE.ASSETS.md`: full CC0 asset license, copied unchanged from the existing official MPFB2 source record beside this folder.

## Source and permission

Official asset listing:
https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html

Official system archive:
https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip

Archive entry directory: `skins/young_asian_male/`.
The listing identifies the author as `makehuman_system` and the asset license as CC0. The included material header names Data Collection AB, Joel Palmius and Jonas Hauquier as the copyright holders at release. Preserve these source records for traceability.

The source archive is 280,737,770 bytes. Only the selected official entries were retrieved by HTTP byte ranges; each decompressed file matched the archive central directory CRC32 and byte count. The PNG additionally passed a full file-integrity check and its dimensions were read. No paint, crop, recolor, generated pixels or resizing was applied to these source files.

## UV and integration boundary

This is a MakeHuman standard body atlas. The repository's `mpfb2/base.obj` is the hm08 base mesh and retains 19,158 vertices and 21,334 texture coordinates with per-face-corner UV indices. It is the appropriate editable source for this atlas.

The original GuWorld `build_portrait_mesh.py` discarded OBJ `vt` data, and `fittedPortrait.ts` created a different angular UV layout. The official atlas cannot be assigned to that layout without further work. Integration must preserve original face-corner UV seams, interpolate UVs at neck clipping intersections and carry the UV data into the runtime head, or bake a new atlas onto the runtime layout.

Use OBJ UV values as provided with the usual Three.js TextureLoader `flipY = true`; do not additionally invert V. Set the color texture to sRGB. A converted glTF texture is handled by the exporter/loader convention. The runtime head, slanted profile, ear, lip and neck alignment still require an actual render and exported GLB roundtrip check.

The source material's MakeHuman shader/SSS settings are not directly portable to Three.js or glTF. Do not represent a color atlas plus roughness constants as authored normal, roughness or subsurface maps. Reusing the old procedural angular-UV bump atlas with these source UVs would be misaligned.

This folder provides a real editable material source and its provenance. Its existence does not certify GuWorld character art, facial rigging, continuous garment skinning, likeness or final performance.
