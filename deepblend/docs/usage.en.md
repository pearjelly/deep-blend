# Using DeepBlend Studio

[简体中文](usage.md) · [English documentation](README.md#english-guides)

DeepBlend runs inside DeepSeek Harness (DSH). Start with the [quick start](quick-start.md), then use the workbench or ask the DeepBlend Studio agent to create and refine a scene. The workbench follows DSH's language setting; English and Chinese are already supported. Theme selection is independent of language and is saved in this browser.

Starting in 0.39.0, the English workbench shows the built-in recipe names, descriptions, and control labels in English, including the dimension controls in saved projects.

## Create, inspect, refine, deliver

1. Open the workbench's Projects page, choose a recipe, adjust its exposed colors, roughness and exposure, enter a title, and create with a preview. Recipe thumbnails show the defaults; changing a control does not rerender the thumbnail.
2. Inspect the actual rendered image. The initial saved version records the recipe's author, license, digest and exact inputs. A technical score alone does not establish that the shape or materials meet your goal.
3. Select an object in the scene tree and edit its shape, position, modeling operations or material. Apply the draft to save a new version and render a preview. Input changes alone do not render.
4. Compare the saved before/after images and inspect details in beauty and clay. Check camera, frame, resolution, samples and color settings before attributing an image difference to your edit.
5. When the scene is ready, save an editable copy, download an existing preview PNG, or start a delivery render. Rendering an entire animation can take hours; use previews to make decisions first.

You can instead ask the agent, for example:

> Start from the glazed handled cup. Keep the camera and lighting fixed, make the cup taller within the supported range, and save a new version. Show me the handle roots and inside of the cup in beauty and clay before any final render.

This is an example request, not a recorded run. In Plan mode, the agent proposes a plan before making changes. The normal loop is read the scene, apply a bounded edit, render a preview, inspect it, and repeat. See [tool contracts](tool-contracts.en.md) for exact calls.

### Preview and export a walnut trivet

In 0.34.0 and later, recipes with multiple cameras let you choose a **Preview camera** when creating a project or saving its assembly dimensions. **Default camera** uses the scene's active camera. Choosing another camera for the preview keeps the scene's active camera for later renders.

1. In **Start**, choose **Walnut trivet**. Set **Slat spacing** to 70 mm and **Edge width** to 0.75 mm, choose the `detail` camera, and click **Create and preview**.
2. Open **Adjust → Resize the assembly**. Change **Slat spacing** to 64 mm, confirm that the preview camera is `detail`, and click **Save assembly dimensions and preview**. Starting in 0.35.0, the resize form offers the camera used by the current saved preview when that camera is still available. In 0.34.0, choose it again.
3. Open **Revisions → Save an editable copy**. Check that **Saved version** shows the current version, `r0002`. Click **Prepare download**, then **Download ZIP**. Extract the ZIP and open `revisions/r0002/scene.blend` in Blender.

## Finding your work

The workbench exposes projects, scene editing, preview comparisons, jobs, QA and saved versions. The current layout also provides Adjust tools for photography and lighting. These views read authoritative Host state.

- Saved scenes survive page reloads. Ordinary unsaved scene/photography drafts belong to the current page session; do not assume they are durable.
- Recipe creation drafts are saved in this browser. After reload, explicitly choose to continue; restoring a draft does not create a project.
- Creation failures preserve the submitted inputs. Retry the same creation to recover a saved result if its response was lost. A new draft remains separate. Do not create another project just because the response is uncertain.
- Background refresh preserves dirty drafts. If another editor advances the saved version, discard/reload deliberately before submitting again; stale drafts cannot overwrite the newer version.
- Preview refresh only rereads artifacts. It does not save or render. Switching projects clears the previous project's preview source.

More detailed records: [creation drafts](creation-drafts.md), [creation recovery](creation-recovery.md), [preview recovery](preview-recovery.md) (Chinese).

## Edit an existing object

Select the object, then use the object editor:

| Control | What to expect |
| --- | --- |
| Position and rotation | The workbench uses millimeters and degrees. Existing scale stays in place; animated channels are locked. |
| Shape | Edit the supported generator's dimensions, profile/path points and segments. These are local dimensions; object scale changes the final size. |
| Modeling operations | Add, reorder or remove bevel, solidify, mirror, array, boolean and supported subdivision operations. Order matters. |
| Material | Choose a saved material and change supported color, roughness or procedural texture controls. The default local edit copies the full material; an explicit shared edit affects the listed users of that material. |
| Apply and preview | Saves one new version, a Blender checkpoint and a real preview. Empty/invalid numeric fields block submission until corrected or discarded. |

Imported models support whole-instance, source-part and original material-slot overrides when the compiled part list is available. Part/slot overrides take precedence over a whole-object material. If the imported material has not been mapped to a project material, choose one explicitly. Image-driven channels cannot be replaced using plain numeric controls. Animated materials cannot always be copied locally; shared edits are available for channels not driven by animation.

Procedural textures offer noise, wave and Voronoi patterns, density/stretch, bump, and color/roughness variation. UV coordinates may name an existing UV layer; blank means the active render layer. A missing layer is rejected without discarding the draft. UV density is relative to the layout, not a manufacturing dimension. Image-material texture controls use the asset panel instead.

For a saved timber half lap, select an inspected image in the asset panel, choose one group and the **Base color** channel, and include its named partner. Both groups use the same image, UV layer, tiling and offset. Each keeps its own roughness value and other image maps. Confirming replacement removes the procedural texture’s color, bump and roughness variation. **Save both timber groups and preview** records the two bindings in one revision.

To repair stretched or collapsed grain while applying the image, enable **Rebuild both UV maps**. Leave the UV layer blank or select `UVMap`. Set the texture direction and repetitions, then use **Preview texture** to see the result from a saved camera. Other image maps that use the same UV layer follow the rebuilt coordinates. **Save both timber groups and preview** records the image and both UV updates in one revision.

For a mesh generator with planar faces, select the option to rebuild per-face UVs on save. Set quarter turns and repeat scale, save, then inspect the actual material. This preserves geometry and materials, supports overlapping UV islands for repeating textures, and rejects non-planar faces. It does not pack an atlas or repair overlapping geometry. See [modeling](modeling.en.md#repeating-texture-uvs).

The handled cup's advanced root spread (`rootTension`) is dimensionless, from 1 to 2.5. Larger values spread the connection surface; the control is not in millimeters. Compare roots with fixed photography rather than assuming a larger value looks better.

For an existing recipe assembly, use its linked dimension controls rather than resizing every member independently. Read the saved parameter state first. Geometry edited outside those bindings may cause a conflict; that refusal protects the manual edit.

## Place a model and frame it

Ask the agent to place the selected model on a support, keeping its horizontal location and orientation. The default `blender_place_on_surface` call measures actual surfaces and moves the subject along world Z. Its `clearanceMm` is a vertical gap, including on a slope. It supports a whole imported instance, and an explicit recipe-assembly scope supports the complete authored desk lamp. It does not prove physical stability or a collision-free movement path.

After moving a product, use **Adjust → Photography and lighting → Complete view**. Select a source camera, frame and complete set of parts; save the fitted view. The desk lamp defaults to all 23 members, including cable and bulb. The operation adds a static camera and retains the original cameras, animation and shots. It does not automatically switch final delivery to the new camera. See [photography](photography-editor.en.md#complete-view).

## Preview and deliver camera motion

For the unreleased independent-creation candidate, prepare the preview and final aspect ratios first. If you change them to 16:9, save the new version, fit the product again and inspect the actual image; the delivery preset can warn about a mismatch but does not change the project aspect ratio for you.

In Export, choose a saved static camera and every visible product member, excluding ground and supports. The complete desk lamp has 23 parts, including the cable. Set a 1–10 second push or pull of 1%–20%; explicitly allow extending the frame range if needed. Generate and watch the low-sample preview from beginning to end before confirming the new motion camera. The selected geometry is checked on every frame, but occlusion, shader displacement, flicker and artistic quality still need visual inspection. A failed or cancelled preview does not save a version. If the save response is lost, retry recovery of the same candidate before creating another.

Prepare all cameras and motion before choosing the final saved version. Render each still as a completed single-frame PNG task and the video as a separate MP4 task from that same version. Check actual resolution, camera, frame range, fps, engine and sample budget; 144 frames are six seconds only at 24 fps. The final video must be watched in full. The editable ZIP can include the completed same-version video and up to 16 completed single-frame image tasks. Previews and arbitrary video frames are not added as image tasks automatically.

The original [camera-motion guide](first-camera-motion.md) and [first-project walkthrough](first-product-creation.md) retain the detailed Chinese instructions and limitations. The existing evidence is maintainer-led; an independent creator has not yet completed acceptance.

## Compare and restore

Applied edits compare the two saved versions involved. A before image appears only when an actual preview with matching recorded conditions is available; missing evidence is shown as unknown. The default preview comparison can also compare consecutive renders, since rerendering alone does not create a version.

In Revisions, compare a historical version with the current version. Viewing a comparison preserves drafts and does not render, restore or create a version. Read the reported rendering differences as well as the pixels.

The editor's restore action restores the **entire scene** from before the edit. It refuses if another version has since become current. For a deliberate historical restore, inspect the history, confirm the target, and then reread the scene before editing. Restore moves the current pointer and keeps all versions; it does not delete the work you left.

## Save a preview PNG or compose a poster

Use the save-PNG control above a rendered image. It downloads that existing image at its displayed size and sample count, without rerendering or using FFmpeg. The filename identifies the version, camera/inspection mode, frame and image digest. Historical, comparison, contact-sheet and beauty/clay images can be saved separately. If provenance is missing or the image was replaced, refresh and follow the displayed reason before retrying. Higher quality output requires a new render.

From Preview or Export (**Poster Studio**), or by asking the agent (`blender_poster_compose`), you can turn any saved preview or completed render frame into a `3:4`, `9:16`, `16:9` or `1:1` commercial poster PNG with native `sharp` + SVG typography, badges and adaptive dark/light themes. The source selector distinguishes verified still renders (sent with `renderJobId` and `frame`) from preview sources (marked **Trial only**). Use **Compose multiple ratios with shared copy** to generate paired portrait/landscape posters with per-item failure retry, and **Save as new copy** in the gallery to edit a new ID while keeping the original poster. Composed posters stay saved under `revisions/<rev>/posters/`.

<a id="editable-snapshot"></a>

## Save an editable copy

Open the workbench **on the computer running the Host**, select the project, and open **Save an editable copy** in Revisions.

From a completed PNG or MP4 in **Export**, choose **Include in editable copy** to open the form with that job and its saved revision selected. Add any other deliverables from the same revision, then choose **Prepare download**.

1. Choose a saved version. Unsaved edits are excluded.
2. Optionally select a completed video, a saved preview, and up to 16 completed single-frame image jobs from that same version. The Host checks their provenance; preparing the ZIP does not rerender them.
3. Choose one of the three mutually exclusive poster modes:
   - **No posters**: omits poster files, specs and manifests.
   - **All in revision**: keeps the legacy full-set semantics (includes older posters; historical source frames are not re-verified individually).
   - **Selected only**: requires Host `snapshotPosterSelectionSupported` and calls the dedicated `POST /deepblend/projects/:projectId/editable-snapshots/selected-posters` route. Nothing is checked by default; select 1–16 posters backed by verified still renders on the same revision. Trial previews, missing sources, externally modified posters (`specDigest`/`sha256` drift), empty selections or missing Host capability disable preparation and never fall back to all posters.
4. Prepare the download, review the fixed package poster receipt after verification completes, then download the ZIP. Confirm completion in your browser's download list.
5. Extract the whole ZIP without changing its structure. Follow its `README.md` to open the saved `scene.blend` under `revisions/`.

> **Historical retrieval vs. re-export, legacy risks, and aspect-ratio framing**: Retrieving an earlier `exportId` (such as package A) validates and streams the frozen archive without recomputing from the live gallery; overwriting a poster ID can make its old single-poster link return `POSTER_NOT_FOUND`, while the old ZIP stays intact. Legacy mis-sourced drafts can still enter **All in revision** exports, whereas **Selected only** rejects unverified/wrong-path drafts (`SNAPSHOT_UNVERIFIED_SOURCE`) and modified/corrupt entries (`SNAPSHOT_SOURCE_CHANGED` / `SNAPSHOT_METADATA_INVALID`). Also note that rendering a native `4:3` camera (such as `metal-lamp@2.3.0`) directly with `still-2560x1440` (`16:9`) and center-cropping to `3:4` can crop product edges; adjust the camera/aspect ratio and inspect typography contrast before commercial delivery. See the [0.42.0 candidate notes](releases/0.42.0.md) and [PR 4 acceptance report](plans/2026-12-22-v042-pr4-selected-poster-acceptance.md) (Chinese).

You can cancel preparation and retry the same request. The workbench tracks your current request separately from the **Last ready ZIP (previous package)**: package A remains downloadable when preparing package B fails or even after B succeeds. Adding unselected posters does not invalidate a selected-poster package. A reload normally recovers both handles; leaving the page alone does not cancel Host preparation. If status is uncertain, recheck or retry the same preparation. Whenever a request handle exists—especially when browser storage is unavailable—a **copyable receipt** displays the project, revision, request/export IDs and digests. Choosing a different version, video or poster selection creates a separate request.

The copy contains the selected version, supported retained external rendering assets and a manifest, rather than all project history. Reference-only images are not added separately. A reference also used for rendering may be retained as a supported asset. Embedded Blender content stays as saved; license declarations are carried over. Read the included manifest for resource limits. A multi-shot video may still depend on the plugin's shot arrangement when rendering again. Export does not establish permission to redistribute third-party content.

If prompted, update the plugin and restart the Host. If no version has been saved, save one before preparing the copy.

## Render and recover a delivery

Preview settings favor quick decisions. Final rendering uses the saved final profile and can be much more expensive. Check the actual engine, resolution, samples and frame range. Historical measurements for a 1080p/256-sample Cycles scene were 19.6–41.4 seconds per frame; these are not a speed promise for your scene.

`blender_final_render` returns a job ID immediately. Follow its persistent status rather than starting another render. Above the configured frame threshold (900 by default), the tool requests operator approval before starting. Network asset imports also require approval. A missing approval response is not consent.

If interrupted, read `blender_job_status` and resume with the original `resumeJobId`. Valid frames remain; only missing/corrupt frames are rerendered. When frames are complete but the video is missing, use `blender_export` for the same job. Read the [English recovery guide](recovery.en.md) before changing files or restarting a job.

Visual review and autofix can make model calls. Deterministic image measurements, model-reported findings, and artistic judgment are separate evidence. Inspect the image and your stated goal even when the technical score is high.
