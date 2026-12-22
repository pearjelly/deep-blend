# DeepBlend Studio

Supports **DSH `0.3.0-rc.2`** (aligned with DeepSeek-V4.1-Flash-1214 and native Messages; legacy `0.1.5-rc.2` / `0.2.x` anchors retired). Historical Flash 1017 notes are archived in [deepseek-1017.md](deepblend/docs/deepseek-1017.md).

![DeepBlend Studio: Create. Refine. Render. A conceptual workflow illustration, not a product screenshot](deepblend/docs/brand/banner.png)

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)

<p align="center">
<strong>Your Blender studio, inside DeepSeek Harness.</strong><br>
Start with a product recipe or your own model. Shape the scene. Compare real renders. Deliver the result.
</p>

<p align="center">
<a href="https://www.npmjs.com/package/@deepblend/dsh-blender-bundle"><img src="https://img.shields.io/npm/v/@deepblend/dsh-blender-bundle?style=flat-square&amp;label=npm&amp;color=EC721F" alt="Latest npm version"></a>
<a href="https://github.com/pearjelly/deep-blend/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/pearjelly/deep-blend/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="Main branch CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-697B96?style=flat-square" alt="MIT license"></a>
</p>

**English** · [简体中文](README.zh.md)

[Quick start](#quick-start) · [See the workbench](#see-the-workbench) · [Documentation](deepblend/docs/README.md) · [Latest release](https://github.com/pearjelly/deep-blend/releases/latest) · [Contribute](CONTRIBUTING.md)

**0.40.0 is published on GitHub and npm.** Request editable Blender ZIPs (with saved previews) from the agent or workbench, keep Blender file-browser paths project-relative, and use English built-in recipe controls. See the [release record](deepblend/docs/releases/0.40.0.md).

The [lamp walkthrough](deepblend/docs/first-product-creation.md) shows how to preview camera motion, choose a saved camera and frame for review, and deliver images, video, and an editable Blender project.

Use **Save an editable copy** on the Revisions page to download a saved version as a ZIP, optionally with a verified completed video. Preparation supports cancellation, retry and recovery after a reload. [How to use it](deepblend/docs/usage.en.md#editable-snapshot).

## Quick start

With **Node.js 24.22.3 or newer**, **DSH 0.3.0-rc.2**, **pnpm 10.28.2** and **Blender 5.2.1** ready:

```sh
npm_config_ignore_workspace_root_check=true npm_config_auto_install_peers=false dsh plugin --profile web add @deepblend/dsh-blender-bundle
dsh web
```

The two environment options apply only to the install command: they allow pnpm to add the plugin at the profile workspace root and use peers supplied by DSH. They do not change global pnpm settings.

Restart an already running `dsh web` after installation. Open the launch link that DSH prints in your browser
to sign in. In a new session, choose the **DeepBlend Studio** preset and open **Blender** in the sidebar.
Both the workbench and agent presets are included.

**First time setting up Blender or DSH?** Follow the [English / Chinese quick-start guide](deepblend/docs/quick-start.md).
FFmpeg and ffprobe are needed when encoding an MP4. Install them with `brew install ffmpeg` on macOS,
`sudo apt install ffmpeg` on Debian/Ubuntu, or `winget install ffmpeg` on Windows. You can create and render scenes before adding them.

<details>
<summary><strong>Other install paths and upgrading an existing installation</strong></summary>

Prebuilt bundle:

```sh
npm_config_ignore_workspace_root_check=true npm_config_auto_install_peers=false dsh plugin --profile web add https://github.com/pearjelly/deep-blend/releases/latest/download/deepblend-bundle.tgz
```

Current source tree:

```sh
npm_config_ignore_workspace_root_check=true npm_config_auto_install_peers=false dsh plugin --profile web add 'github:pearjelly/deep-blend#path:/packages/deepblend/bundle'
```

The quoted `#path:` form keeps the shell from treating `#` as a comment. Source installs may need the build approval
reported by DSH; follow that message. **pnpm** must be on `PATH` for every install route.

Already installed? Replace the existing registration before adding the new package, then restart `dsh web`:

```sh
dsh plugin --profile web remove @deepblend/dsh-blender-bundle
npm_config_ignore_workspace_root_check=true npm_config_auto_install_peers=false dsh plugin --profile web add @deepblend/dsh-blender-bundle
```

See the [installation and upgrade guide](deepblend/docs/install.md) for configuration and storage details.

</details>

## New case: Night Shift

[![Night Shift / 夜班](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/charge-study/night-shift-loop.webp)](https://pearjelly.github.io/deep-blend/charge-study/)

Created through DeepSeek Harness with the installed deep-blend **0.5.0** plugin: Blender’s official CHARGE Packbot, a new industrial set, lighting and six seconds of camera motion. **79 mesh parts, 511,595 polygons, 19 packed images; 1080p / 24 fps / 144 actually rendered frames.** An independent DSH replay matched the scene digest; the frame-72 preview differed by at most 1/255 per channel.

[播放视频 / Watch](https://pearjelly.github.io/deep-blend/charge-study/) · [复现指南 / Replay guide](https://github.com/pearjelly/deep-blend/blob/main/deepblend/showcase/charge-study/README.md) · [完整复现素材 / Replay inputs](https://github.com/pearjelly/deep-blend/releases/download/v0.8.1/night-shift-replay.zip)

The robot uses the source asset’s static frame-1 pose; the film demonstrates the new set and camera motion. **CHARGE Packbot © Blender Studio / Blender Foundation — CC-BY**; new scene code is MIT. The promotional edit only adds titles and attribution. Release 0.8.1 includes replay inputs under `examples/charge-study/`; the guide pins the verified 0.5.0 environment.


## New case: Courtyard Pagoda

[![Courtyard pagoda key frame](deepblend/docs/assets/showcase/pagoda/poster.png)](https://pearjelly.github.io/deep-blend/pagoda/)

The latest case film is a five-shot courtyard pagoda sequence: 37.5 seconds, 900 frames, 24 fps, 1280 × 720, rendered with Cycles at 128 samples. [Watch the film and view key frames](https://pearjelly.github.io/deep-blend/pagoda/) · [Case notes](deepblend/showcase/pagoda/README.md) · [Asset credits](deepblend/docs/assets/showcase/pagoda/CREDITS.md).

### Reference Reconstruction → Native Poster Showcase (`interior-poster`)

| 1. Reference Photo (`layout` + `atmosphere`) | 2. Reconstructed 3D Render (`2560×1440`) | 3. Native `sharp + SVG` Poster (`1800×2400`) |
| --- | --- | --- |
| [![Golden hour living room reference](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/interior-poster/reference-living-room.png)](deepblend/docs/assets/showcase/interior-poster/reference-living-room.png) | [![Quiet Living 2560x1440 Cycles AgX render](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/interior-poster/hero-2560x1440.png)](deepblend/docs/assets/showcase/interior-poster/hero-2560x1440.png) | [![Quiet Living 3:4 editorial poster](https://raw.githubusercontent.com/pearjelly/deep-blend/main/deepblend/docs/assets/showcase/interior-poster/poster-vertical-3x4.png)](deepblend/docs/assets/showcase/interior-poster/poster-vertical-3x4.png) |

Also verified in the same end-to-end run: [side-by-side reference comparison sheet](deepblend/docs/assets/showcase/interior-poster/reference-vs-render.png), [3/4 clay structural review](deepblend/docs/assets/showcase/interior-poster/clay-3quarter.png), [16:9 architectural-split poster](deepblend/docs/assets/showcase/interior-poster/poster-wide-16x9.png), `shadowCatcher` transparent floor pass, and Blender reopening of the editable ZIP export. [Full case notes & replay script](deepblend/showcase/interior-poster/README.md) · [MIT Credits](deepblend/showcase/interior-poster/CREDITS.md).

## Real work: light and material

Three product studies made with the locally installed DeepBlend plugin: amber glass, a champagne-metal lamp and a speaker with a physical woven grille. Each includes a high-resolution hero, a material close-up and a **6-second / 1080p / 24 fps** camera animation.

| 琥珀时间 · Amber Atlas | 金色暮光 · Solstice | 织声 · Nocturne |
| --- | --- | --- |
| [![Actual DeepBlend camera animation: amber glass and ivory glaze](deepblend/docs/assets/showcase/amber-atlas-loop.webp)](deepblend/docs/assets/showcase/amber-atlas-hero.png) | [![Actual DeepBlend camera animation: champagne metal lamp](deepblend/docs/assets/showcase/solstice-loop.webp)](deepblend/docs/assets/showcase/solstice-hero.png) | [![Actual DeepBlend camera animation: wood finish and woven grille](deepblend/docs/assets/showcase/nocturne-loop.webp)](deepblend/docs/assets/showcase/nocturne-hero.png) |
| [Play MP4](deepblend/docs/assets/showcase/amber-atlas.mp4) | [Play MP4](deepblend/docs/assets/showcase/solstice.mp4) | [Play MP4](deepblend/docs/assets/showcase/nocturne.mp4) |

The inline previews sample the actual films at 12 fps; the MP4s retain all 144 rendered frames at 24 fps. Click a preview for its 2560×1440 still.

[Open the gallery](https://pearjelly.github.io/deep-blend/) · [Scene sources and rebuild](deepblend/showcase/README.md) · [Render provenance](deepblend/docs/assets/showcase/manifest.json) · [Official Blender visual references](deepblend/showcase/REFERENCES.md)

The scenes and output come from editable SceneSpec and actual rendering. Official Blender examples informed the lighting and material direction; no official demo model, texture or movie frame is used in these three product studies.

## Make something concrete

These are **actual Blender renders**, with [reproducible source scenes and image provenance](deepblend/benchmarks/previews/manifest.json).
The cup image comes from the [recorded tutorial](deepblend/docs/assets/creator-tutorial/manifest.json).

| Metal task lamp | Glass and ceramic |
| --- | --- |
| [Cycles render of a metal task lamp](deepblend/benchmarks/previews/metal-lamp-hero.png) | [Cycles render of a hollow glass vessel and ceramic tray](deepblend/benchmarks/previews/glass-ceramic-hero.png) |
| **Desktop speaker** | **Glazed handled cup** |
| [Cycles render of a desktop speaker](deepblend/benchmarks/previews/modular-speaker-hero.png) | [Original PNG from the glazed cup walkthrough](deepblend/docs/assets/creator-tutorial/cup-final-frame.png) |
| **Walnut lattice trivet (`1.3.0`)** | **Warm living room — Built-in Recipe #6 (`1.0.0`)** |
| [16:9 Cycles render of the walnut trivet](deepblend/recipes/walnut-trivet/preview.png) | [Cycles render of the multi-subject warm living room](deepblend/recipes/interior-living/preview.png) |

Pick a [recipe](deepblend/docs/recipes.md), adjust its exposed color, roughness and exposure, and create a project with a rendered preview.
Creation errors keep your inputs and offer repair guidance and explicit retry. If a saved project's reply was lost, retry recovers it without creating another project. [Browser creation drafts](deepblend/docs/creation-drafts.md) can be explicitly continued after reload or reopening, with separate drafts for each page.
Or start with your own glTF, GLB or OBJ model and its external textures.

**Keep a setup you like:** [reuse photography from a saved work and version](deepblend/docs/photography-editor.en.md#reuse-saved-photography), apply its camera settings and lights to a draft, then inspect and save. Models and materials stay with the destination work.

**Start with a product:** create the champagne metal lamp, then continue editing the same saved work.
The [lamp walkthrough](deepblend/docs/first-product-creation.md) covers three images, a six-second film, and an editable ZIP from the same revision. The [cup walkthrough](deepblend/docs/creator-tutorial.md) is a geometry exercise with a known handle-root bulge.

## Choose how you work

| Start here | What you do | Guide |
| --- | --- | --- |
| **Create in the workbench** | Use a recipe or import a model; edit dimensions, materials, cameras and lights | [Workbench guide](deepblend/docs/usage.en.md) |
| **Work with an agent** | Describe a scene, inspect previews and make bounded changes with the DeepBlend Studio preset | [Agent creation guide](deepblend/docs/quick-start.md#work-with-an-agent) |
| **Build your own recipes or tools** | Validate scene documents and content through the typed public SDK | [Authoring SDK](deepblend/docs/public-api.md) |

The agent preset provides **21 model-visible tools** for scenes, assets, complete fitted views, previews, visual review, poster composition and delivery.
You can use the gallery and manual workbench controls for your first creation before asking an agent to edit it.

Try this in a session using the DeepBlend Studio preset:

> List the available product recipes. Show me the glazed handled cup and its parameters before creating anything.
> After I choose the values, create a preview. Keep later material and lighting changes in separate revisions.

This is an example request, not a recorded run. Use the [tool guide](deepblend/docs/tool-contracts.en.md) to inspect what each operation does.

## From a starting point to a saved result

| Step | In the studio | What stays inspectable |
| --- | --- | --- |
| **Create** | Start from a recipe or upload a model bundle, texture or environment map | Recipe version, original resource paths and source bytes |
| **Refine** | Edit shape, bevels, arrays, local materials and procedural surface grain; adjust cameras and lights | A new saved scene revision for each accepted change |
| **Review** | Compare previews, inspect fixed-view beauty/clay images, and save reference images with a design goal | The actual image, camera, frame and render conditions |
| **Deliver** | Render PNG frames and encode an MP4; cancel or resume a job | Frame progress, actual render settings and delivery provenance |

[Assets](deepblend/docs/assets.md) · [Modeling](deepblend/docs/modeling.en.md) · [Photography](deepblend/docs/photography-editor.en.md) · [Inspection](deepblend/docs/inspection.md) · [Recovery](deepblend/docs/recovery.en.md)

The 0.9.0 public three-route check used paired DSH 0.1.5-rc.2 and pnpm 9.15. For source/npm installation, the temporary profile explicitly allowed workspace-root installation and used peers supplied by the installed DSH; fetching newer peers had failed on `dsh-type-meta`. These options apply only to this command:

```sh
npm_config_ignore_workspace_root_check=true npm_config_auto_install_peers=false dsh plugin --profile web add @deepblend/dsh-blender-bundle
```

The prebuilt tarball was independently installed. Keep DSH's explicit source-build approval prompts.

## See the workbench

The Lighttable workbench below was captured from a running DSH session in a real browser.
[Capture details and source hashes](deepblend/docs/assets/lighttable/README.md) include the desktop and narrow views. These are **product screenshots and render output**; the banner above is an illustration.

![Actual Lighttable workbench showing the saved cup preview and revision history](deepblend/docs/assets/lighttable/workbench.png)

<details>
<summary><strong>Preview comparison and the rendered contact sheet</strong></summary>

The comparison and contact sheet were produced by `deepblend/tools/capture-docs-images.mjs`. The comparison displays actual saved previews from two revisions; image and source hashes are retained in the [capture manifest](deepblend/docs/images/manifest.json), alongside the earlier workbench screenshot.

![Actual before/after revision previews with their own image digests and timestamps](deepblend/docs/images/preview-compare.png)

The contact sheet combines animation sample frames with additional inspection viewpoints.

![Actual seven-view Blender contact sheet](deepblend/docs/images/render-contact-sheet.png)

</details>

## Why the iteration stays inspectable

- **Saved history.** An accepted edit creates an immutable revision. Restoration moves the current pointer while keeping the intervening history.
- **Source-led scenes.** **SceneSpec is the source of truth; `.blend` is a compiled artifact.** Scenes can be rebuilt from the declared inputs and locked resources.
- **Recoverable delivery.** Frame files are checked rather than trusted from a counter. Resume renders missing or invalid frames; complete frames can proceed directly to encoding.
- **Explicit render budgets.** Expensive operations use an approval gate, and the requested scene revision remains attached to the job.
- **Separate kinds of evidence.** Technical measurements and image-backed artistic review are distinct; a higher score does not establish a better-looking result.

[Artistic review](deepblend/docs/artistic-review.md) · [Runtime and recovery](deepblend/docs/recovery.en.md) · [Security controls](deepblend/docs/security.md)

## Documentation by task

| I want to… | Start here |
| --- | --- |
| Install, configure Blender, or update the plugin | [Quick start](deepblend/docs/quick-start.md) · [Installation](deepblend/docs/install.md) |
| Complete my first creation | [Lamp walkthrough](deepblend/docs/first-product-creation.md) |
| Import my own model, textures or environment | [Asset library](deepblend/docs/assets.md) |
| Tune the shape or photography | [Modeling](deepblend/docs/modeling.en.md) · [Camera and light editing](deepblend/docs/photography-editor.en.md) |
| Compare versions and investigate a rough result | [Fixed-view inspections](deepblend/docs/inspection.md) · [References](deepblend/docs/reference-images.md) |
| Resume a render or recover a saved scene | [Recovery](deepblend/docs/recovery.en.md) |
| Author a recipe or integrate the SDK | [Recipes](deepblend/docs/recipes.md) · [Public API](deepblend/docs/public-api.md) |
| Contribute, reproduce evidence or inspect limitations | [Contributing](CONTRIBUTING.md) · [Acceptance register](deepblend/docs/milestone-status.md) |

Browse the [documentation hub](deepblend/docs/README.md#english-guides). English guides cover the workbench,
modeling, photography, recovery and agent tools. Detailed experiment records and several specialist guides remain in Chinese;
each English guide links to its Chinese companion and keeps commands, field names and limits consistent with the implementation.

For a public, pinned recovery experiment, see the [minimal animation reproduction](deepblend/reproductions/recovery-v0.11.0/README.md): scripts, expected and observed results, logs, frame checksums, and the exact tested source commit.

## Questions before you start

<details>
<summary><strong>Do I need an AI model to create my first project?</strong></summary>

The workbench gallery, editing controls and local renders can be used directly. Agent conversation and model-based visual review use the model configured in DSH.

</details>

<details>
<summary><strong>Does this replace Blender's desktop editor?</strong></summary>

DeepBlend builds and iterates declared scenes through its supported workbench controls and runtime contract.
It requires a Blender installation. The [modeling guide](deepblend/docs/modeling.en.md) describes the supported generators and edits.

</details>

<details>
<summary><strong>Where do my projects live?</strong></summary>

An ordinary installation stores projects below your DSH home. Source-development tools can use a repository-local store.
See [storage and recovery](deepblend/docs/install.md) before changing that configuration.

</details>

<details>
<summary><strong>Are every platform and every artistic result validated?</strong></summary>

The managed Blender download targets macOS arm64; other platforms require their own Blender installation and configuration.
CI also checks selected Linux x64 paths. Actual coverage and open artistic/user-adoption work are recorded in the [acceptance register](deepblend/docs/milestone-status.md).

</details>

Blender's upstream Linux download is `linux-x64`; Linux arm64 needs a distribution package or a self-built Blender.
The repository's managed installer targets macOS arm64. See the [platform details](deepblend/docs/install.md#0-前提)
for executable paths and the limits of cross-platform validation.

## For contributors

**SceneSpec → Blender runtime → preview / frames → review / delivery.** The master specification is [SPEC.md](SPEC.md).
The host composition owns shared services; the agent preset owns a session's model-visible tools; the runtime executes controlled Blender work.

| Development prerequisite | Declared floor |
| --- | --- |
| **Node.js** | ≥ 24 for the packages; the pinned DSH CLI requires 24.22.3+ (or >=26.13.1) |

```sh
npm run dev:setup
npm run dev:test
```

Full native acceptance remains a separate entry:

```sh
bash deepblend/tests/run-all.sh      # 61 suites; README.zh.md carries the measured snapshot
```

[Development setup](deepblend/development/README.md) · [CI scope and artifacts](deepblend/docs/ci.md) · [Architecture decisions](deepblend/docs/architecture-decisions.md)

## Release and community

[Latest release](https://github.com/pearjelly/deep-blend/releases/latest) · [Changelog](CHANGELOG.md) · [Report a bug](https://github.com/pearjelly/deep-blend/issues/new/choose) · [Propose a feature](https://github.com/pearjelly/deep-blend/issues/new/choose)

**MIT** — [License](LICENSE). Security reports follow [SECURITY.md](SECURITY.md). Read [CONTRIBUTING.md](CONTRIBUTING.md)
for development and evidence requirements. The Chinese README retains the measured test totals and their caveats;
per-milestone conclusions are kept in the acceptance register.
