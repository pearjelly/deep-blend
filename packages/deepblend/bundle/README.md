# DeepBlend Studio

![DeepBlend Studio — Create. Refine. Render. Workflow illustration](https://raw.githubusercontent.com/pearjelly/deep-blend/v0.3.1/deepblend/docs/brand/banner.png)

[![npm](https://img.shields.io/npm/v/@deepblend/dsh-blender-bundle?color=ef7f30)](https://www.npmjs.com/package/@deepblend/dsh-blender-bundle) [![License: MIT](https://img.shields.io/badge/License-MIT-9baec9)](https://github.com/pearjelly/deep-blend/blob/main/LICENSE)

**Create a product scene. Refine its shape, materials and lighting. Render the result — inside DSH.**

DeepBlend Studio brings a Blender workbench and an agent preset to
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Start with a ready-to-create
recipe or import your own model, then compare real renders as you work.

[中文介绍](https://github.com/pearjelly/deep-blend/blob/main/packages/deepblend/bundle/README.zh.md)
· [Start your first creation](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/usage.en.md#create-inspect-refine-deliver)
· [Quick start](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/quick-start.md)

## See the workbench

![Actual Lighttable workbench showing a saved cup preview and delivery controls](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/lighttable/workbench.png)

Captured from a running DSH workbench in a real browser with Chinese selected; the workbench follows the DSH language setting. [Desktop and narrow capture details](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/lighttable/README.md) record the loaded UI and exact image hashes. The earlier comparison and contact sheet retain their separate `capture-docs-images.mjs` provenance in the [documentation image manifest](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/images/manifest.json).

## Real work: light and material

Starting with 0.3.3, `deepblend-doctor` checks supported executable versions and reports
installation blockers, with separate PNG and MP4 tool readiness. See the
[environment check guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/environment-check.md)
for commands and scope. It does not change profiles or project files.

Three product studies made with the locally installed DeepBlend plugin: amber glass, a champagne-metal lamp and a speaker with a physical woven grille. Each includes a high-resolution hero, a material close-up and a **6-second / 1080p / 24 fps** camera animation.

| 琥珀时间 · Amber Atlas | 金色暮光 · Solstice | 织声 · Nocturne |
| --- | --- | --- |
| [![Actual DeepBlend camera animation: amber glass and ivory glaze](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/amber-atlas-loop.webp)](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/amber-atlas-hero.png) | [![Actual DeepBlend camera animation: champagne metal lamp](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/solstice-loop.webp)](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/solstice-hero.png) | [![Actual DeepBlend camera animation: wood finish and woven grille](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/nocturne-loop.webp)](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/nocturne-hero.png) |
| [Play MP4](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/amber-atlas.mp4) | [Play MP4](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/solstice.mp4) | [Play MP4](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/nocturne.mp4) |

The inline previews sample the actual films at 12 fps; the MP4s retain all 144 rendered frames at 24 fps. Click a preview for its 2560×1440 still.

[Open the gallery](https://pearjelly.github.io/deep-blend/) · [Scene sources and rebuild](https://github.com/pearjelly/deep-blend/blob/main/deepblend/showcase/README.md) · [Render provenance](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets/showcase/manifest.json) · [Official Blender visual references](https://github.com/pearjelly/deep-blend/blob/main/deepblend/showcase/REFERENCES.md)

The scenes and output come from editable SceneSpec and actual rendering. Official Blender examples informed the lighting and material direction; no official demo model, texture or movie frame is used in these three product studies.


## New case: Night Shift

[![Night Shift / 夜班](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/charge-study/night-shift-loop.webp)](https://pearjelly.github.io/deep-blend/charge-study/)

Created through DeepSeek Harness with the installed deep-blend **0.5.0** plugin: Blender’s official CHARGE Packbot, a new industrial set, lighting and six seconds of camera motion. **79 mesh parts, 511,595 polygons, 19 packed images; 1080p / 24 fps / 144 actually rendered frames.** An independent DSH replay matched the scene digest; the frame-72 preview differed by at most 1/255 per channel.

[播放视频 / Watch](https://pearjelly.github.io/deep-blend/charge-study/) · [复现指南 / Replay guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/showcase/charge-study/README.md) · [完整复现素材 / Replay inputs](https://github.com/pearjelly/deep-blend/releases/download/v0.8.1/night-shift-replay.zip)

The robot uses the source asset’s static frame-1 pose; the film demonstrates the new set and camera motion. **CHARGE Packbot © Blender Studio / Blender Foundation — CC-BY**; new scene code is MIT. The promotional edit only adds titles and attribution. Release 0.8.1 includes replay inputs under `examples/charge-study/`; the guide pins the verified 0.5.0 environment.


## From a starting point to a saved result

- **Continue a creation draft.** Reload or reopen the workbench, explicitly restore inputs saved in this browser, then create or retry the captured request. Restoring never submits automatically. [Draft guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/creation-drafts.md).
- **Compare starting points.** Switch recipes and keep each set of edits; resetting affects only the selected recipe. Comparison settings also stay with your browser draft. [Comparison guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/recipe-comparison.md).
- **Review saved versions.** Open a saved/current comparison from history, keep unsaved edits, and read differences for the displayed pair. Viewing does not restore or render. [Version guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/version-comparison.md).
- **Start with something concrete.** Choose a living room, walnut trivet, lamp, glass-and-ceramic scene, speaker or handled
  cup from the recipe gallery; adjust its exposed parameters and create a project with a real preview.
- **Bring your own assets.** Preview and insert GLB, glTF or OBJ models. Select multiple files or
  a directory to keep external textures and buffers together; add image textures and HDR/EXR lighting.
- **Shape the scene.** Edit dimensions, profiles, bevels, arrays and local materials. Adjust
  existing cameras and lights, or add an area fill light, directly in the workbench. Reuse camera settings and the light rig from a saved work and version, check the draft, then explicitly save.
- **Judge the actual change.** Compare saved revisions, inspect a fixed camera and frame in
  beauty or clay mode, save reference images with your design goal, and compare saved renders side by side against reference photos.
- **Deliver selected posters.** Save a new layout alongside the original. Include 1–16 posters based on verified stills from the same revision in an editable ZIP. Use the previous receipt to retrieve the earlier ZIP.
- **Finish or pick up later.** Render PNG frames and an MP4, compose multi-size PNG posters in Poster Studio, inspect job progress, cancel work
  or resume missing frames. Completed frames can continue straight to encoding; delivery records
  retain frame sources and actual render settings.

The agent preset exposes **21 tools** for scene editing, complete fitted views, previews, visual review, poster composition and delivery.
Immutable revisions keep earlier scene states available, and expensive operations use an approval gate.

## Install

Recommended — the published npm package:

```sh
dsh plugin --profile web add @deepblend/dsh-blender-bundle
```

Or install the prebuilt release bundle:

```sh
dsh plugin --profile web add https://github.com/pearjelly/deep-blend/releases/latest/download/deepblend-bundle.tgz
```

For the current source tree:

```sh
dsh plugin --profile web add 'github:pearjelly/deep-blend#path:/packages/deepblend/bundle'
```

Restart `dsh web`, select the **DeepBlend Studio** preset in a new session, and open the
Blender workbench in the sidebar. Installation adds both the workbench and agent presets.

**Requirements:** DSH **0.3.0-rc.2** on Node.js **24.22.3 or newer** (or >=26.13.1), Blender **5.2.1**, and FFmpeg/ffprobe for MP4 delivery.
The managed Blender installer supports macOS arm64; on other platforms install Blender yourself
and configure `blenderPath`. See the installation guide for setup and platform details.
Source installs may require the build approval that DSH reports.

Version 0.3.4 adds **Save preview PNG** above previews, comparisons and inspection images. It checks the displayed source and saves the original bytes without a video encoder or another render.

Version 0.3.5 keeps creation inputs after failures, adds repair guidance and explicit retry, and recovers a saved project when its reply was lost. Newer drafts and later revisions are preserved. Drafts and retry keys remain in the current page; see the [creation recovery guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/creation-recovery.md).

## Your first creation: a lamp

1. In the workbench, create the champagne metal desk lamp and choose its exposed finish and dimensions. Inspect the real saved preview.
2. Adjust the linked shade diameter, save a new version, and compare the actual images. Keep material and lighting changes separate when isolating their effect.
3. Save a complete view of all lamp parts. For camera motion, prepare the delivery aspect ratio, generate a low-sample preview, and watch it before saving the motion camera.
4. Render the images and video you need from the same saved version. Download the verified outputs and save an editable copy with the selected completed media.

[English workbench guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/usage.en.md) · [Camera motion steps](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/usage.en.md#preview-and-deliver-camera-motion) · [Detailed first-project walkthrough (Chinese)](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/first-product-creation.md)

The earlier [glazed cup walkthrough](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/creator-tutorial.md) remains a useful fixed-view exercise; its handle roots have a known visible seam that has not passed artistic review.

## Find your next step

[Import your own models](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/assets.md)
· [Shape and material editing](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/modeling.en.md)
· [Camera and lighting](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/photography-editor.en.md)
· [Recovery](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/recovery.en.md)
· [Agent tools](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/tool-contracts.en.md)
· [Documentation index](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/README.md#english-guides)

## What is new in 0.3.2

A clearer Blender workbench: choose light or dark appearance, browse scene contents beside the object
editor, and keep creation and apply actions within reach. Unsaved-change and invalid-number feedback
help you see what still needs attention. Both the DSH panel and standalone page adapt to narrower spaces.

## Branding and onboarding from 0.3.1

A clearer first-use journey, consistent branding, task-oriented guides and refreshed package introductions.
The scene tools and runtime behavior remain those of 0.3.0. [Changelog](https://github.com/pearjelly/deep-blend/blob/main/CHANGELOG.md).

## Product capabilities from 0.3.0

Product recipes and object editing, an asset library with browser model bundles, camera and light
editing, fixed-view inspection history, more reliable render selection and recovery, and a typed
public authoring SDK are now included in the published release.

[Release notes](https://github.com/pearjelly/deep-blend/releases/tag/v0.3.0)
· [Author your own recipes](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/recipes.md)
· [Public SDK](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/public-api.md)
· [Recovery guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/recovery.md)

## For maintainers

This package supplies the Host composition: it mounts the Blender runtime, project/revision
host, browser UI and preset deployer with configuration. It is not a meta-package that lists
other market plugins; its dependencies are DeepBlend's own modules. SceneSpec is the source
of truth, and `.blend` is a compiled artifact.

| Source package | Responsibility |
| --- | --- |
| [contracts](../contracts) | SceneSpec, schemas and public authoring SDK |
| [provider-local](../provider-local) | Blender execution and scene compilation |
| [host](../host) | Projects, revisions, assets and render jobs |
| [ui](../ui) | Workbench and browser client |
| [tool](../tool) | Model-visible tools |
| [preset](../preset) | Agent presets and their deployment |

[Full README](../../../README.md) · [Manuals](../../../deepblend/docs/)
· [Listing source](../../../deepblend/docs/listing-entry.yml)

[Report a bug](https://github.com/pearjelly/deep-blend/issues/new?template=bug_report.yml)
· [Request a feature](https://github.com/pearjelly/deep-blend/issues/new?template=feature.yml)

Preview reads belong to the selected work. Failed reads offer an explicit refresh while preserving edits; see [preview recovery](../../../deepblend/docs/preview-recovery.md).


Minimum supported DSH version is **0.3.0-rc.2** (aligned with DeepSeek-V4.1-Flash-1214 and native Messages; legacy `0.1.5-rc.2` / `0.2.x` anchors retired). Historical notes: [deepseek-1017.md](https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/deepseek-1017.md).
