# Assets & Provenance Credits (`interior-poster`)

1. **Original Procedural Reference Photograph (`reference-living-room.png`)**
   - **Author**: DeepBlend contributors
   - **License**: MIT
   - **Source / Reproduction**: Rendered procedurally inside this repository using Blender 5.2.1 LTS Cycles (`48` samples, `AgX`, `1280×960`) from the inline inspiration `SceneSpec` in `deepblend/showcase/interior-poster/replay-case.mjs`; ancillary PNG text/time/EXIF chunks stripped. Zero third-party stock photography or copyrighted furniture models were used.

2. **Reconstructed 3D Scene (`scene-spec.json`, `hero-2560x1440.png`, `clay-3quarter.png`)**
   - **Author**: DeepBlend contributors
   - **License**: MIT
   - **Source / Reproduction**: Pure declarative `deepblend.scene/v1` specification (65 procedural entities, procedural PBR noise shaders and finishes) derived from built-in recipe `deepblend.interior-living@1.0.0`, rendered natively in Blender 5.2.1 LTS (`Cycles` + `AgX`, up to `2560×1440 @ 128 samples`).

3. **Side-by-Side Reference Comparison (`reference-vs-render.png`)**
   - **Author**: DeepBlend contributors
   - **License**: MIT
   - **Source / Reproduction**: Generated directly by `@deepblend/dsh-blender-host` via `studio.renderViews({ compareReferenceId: "living-room-ref", compareGuides: true })`.

4. **Compositional Posters (`poster-vertical-3x4.png`, `poster-wide-16x9.png`)**
   - **Author**: DeepBlend contributors
   - **License**: MIT
   - **Source / Reproduction**: Composed directly by `@deepblend/dsh-blender-host`'s built-in zero-external-dependency engine (`sharp@0.35.5 + SVG`, renderer ID `deepblend.sharp-svg/v1`) using verified `2560×1440` render frame provenance (`renderJobId` + `frame: 1`) and `poster-spec.json`.
