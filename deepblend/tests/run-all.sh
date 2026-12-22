#!/usr/bin/env bash
# DeepBlend — the complete acceptance suite.
#
# Runs the fast unit/contract suites first, then the end-to-end suites that need
# a real Blender and a real Cordis process. Every suite must pass for the current
# milestone to be considered green.
#
# M0 delivered the minimal vertical slice (capability detection).
# M1 added the batch SceneSpec loop (projects, revisions, patch, preview).
# M2 added the visual loop (multi-view preview, contact sheet, measurements, scoring,
# automated repair, and the three planted-defect fixtures).
# M3 added the persistent delivery render: the durable job store, the harness job
# projection, cancellation with a measured process-gone check, the restart reconciler,
# the frame ledger, resume-from-missing, and the MP4 + delivery manifest. Its two
# suites render at 1080p for real and encode with real ffmpeg, so they are the slowest
# in the run.
# M4 adds the workbench UI. `composition/ui-plane.e2e.mjs` drives the Host half and
# loads the real client bundle; `e2e/ui.e2e.mjs` starts its OWN `dsh web` (a client
# package is only recognised by a process started after it declared `dsh.client`),
# drives a real Chrome over the DevTools protocol, and checks the disk after every
# click. It uses its own project store, so it can run while a real GUI is up. `e2e/visual-live.e2e.mjs` is deliberately NOT part of this run: it spends
# real model calls and needs an API key, so it is run explicitly before a commit that
# touches the reviewer, the prompt, the sheet compositor or the scorer.
# M6 adds the standalone fullscreen workbench: one new Host route that answers an
# HTML document, and `e2e/workbench-page.e2e.mjs`, which opens that route in the same
# real Chrome and asserts — off the network — that the page loaded the CONSOLE's own
# client bundle out of the boot graph rather than a copy of the workbench.
#
# Usage: bash deepblend/tests/run-all.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

BLENDER="${DEEPBLEND_BLENDER_PATH:-$ROOT/.tools/Blender.app/Contents/MacOS/Blender}"
if [ ! -x "$BLENDER" ]; then
  echo "Blender not found at $BLENDER"
  echo "The Blender suites cannot run. See deepblend/docs/dsh-baseline.md §5."
  # THE FIX, NAMED, AT THE MOMENT SOMEBODY MEETS THIS. On any platform the managed install
  # does not serve (everything but macOS arm64), the reader has just installed Blender
  # themselves and told the PRODUCT about it — `blenderPath` in the operator layer — and this
  # script would still say "not found", because the suites read a different variable. MEASURED
  # on a Linux container: that is the exact moment the two names have to be told apart.
  echo "On a platform the managed install does not serve: install Blender 5.2.1 yourself, then"
  echo "  DEEPBLEND_BLENDER_PATH=/path/to/blender bash deepblend/tests/run-all.sh"
  echo "That variable is what these SUITES read. The installed product reads \`blenderPath\` on the"
  echo "deepblend-blender-runtime row of the operator layer — set both, and they are not the same key."
  exit 2
fi

failed=0

run_suite() {
  local label="$1"; shift
  echo ""
  echo "══════ $label ══════"
  if "$@"; then
    echo "✓ $label"
  else
    echo "✗ $label"
    failed=$((failed + 1))
  fi
}

run_suite "unit + contract (no Blender required)" \
  node deepblend/tests/run.mjs

run_suite "Blender capability probe (M0)" \
  node deepblend/tests/blender-integration/probe.e2e.mjs

run_suite "Blender batch SceneSpec + revision loop (M1)" \
  node deepblend/tests/blender-integration/fixture.e2e.mjs

run_suite "Public runtime conformance: packed checker, native evidence, cancellation and partial resume" \
  node deepblend/tests/blender-integration/runtime-conformance.e2e.mjs

run_suite "Saved native local surface rays: analytic dimensions, overlap, occlusion and explicit refusals" \
  node deepblend/tests/blender-integration/surface-inspection.e2e.mjs

run_suite "Surface placement: saved mesh contact, rigid imported hierarchies and same-frame previews" \
  node deepblend/tests/blender-integration/surface-placement.e2e.mjs

run_suite "Handled cup: public generator, closed mesh, dimensional edits and immutable inspections" \
  env DEEPBLEND_CUP_GROUP=all node deepblend/tests/blender-integration/handled-cup.e2e.mjs

run_suite "Model resource bundles: glTF/GLB/OBJ textures, locked files and old revision rebuild" \
  node deepblend/tests/blender-integration/asset-bundle.e2e.mjs

run_suite "Asset library: real uploads, isolated previews and source fidelity" \
  node deepblend/tests/blender-integration/asset-library.e2e.mjs

run_suite "Fixed-view inspections: isolated beauty/clay, measured cameras and source protection" \
  node deepblend/tests/blender-integration/diagnostic-preview.e2e.mjs

run_suite "Blender live session: one process, many operations (M6 Live Bridge, transport)" \
  node deepblend/tests/blender-integration/live-session.e2e.mjs

run_suite "Host composition activation" \
  node deepblend/tests/composition/activation.e2e.mjs

run_suite "Agent preset tool plane + degradation path (M0)" \
  node deepblend/tests/composition/tool-plane.e2e.mjs

run_suite "Agent preset M1 tool plane (all seven tools)" \
  node deepblend/tests/composition/tool-plane-m1.e2e.mjs

run_suite "Blender visual loop: multi-view, scoring, repair, handover (M2)" \
  node deepblend/tests/blender-integration/visual-loop.e2e.mjs

run_suite "Agent preset M2 tool plane (all ten tools, image return)" \
  node deepblend/tests/composition/tool-plane-m2.e2e.mjs

run_suite "Blender persistent render job: restart, resume, cancel, delivery (M3)" \
  node deepblend/tests/blender-integration/render-job.e2e.mjs

run_suite "Saved-shot delivery: native camera cuts, per-frame evidence and frozen selection on resume" \
  node deepblend/tests/blender-integration/shot-render.e2e.mjs

run_suite "Completed frames: native encoding, process cancellation and prior delivery protection (no Blender)" \
  node deepblend/tests/e2e/complete-frame-delivery.e2e.mjs

run_suite "Agent preset M3 tool plane (all twenty-one tools, real delivery)" \
  node deepblend/tests/composition/tool-plane-m3.e2e.mjs

run_suite "M5 hardening: allowlist, deadline, capture cap, budgets, workspace boundary" \
  node deepblend/tests/composition/hardening.e2e.mjs

run_suite "M5 concurrency: two sessions on one store, and the realms that keep them apart" \
  node deepblend/tests/composition/concurrency.e2e.mjs

run_suite "M5 approval: the threshold refuses an unapproved expensive render" \
  node deepblend/tests/composition/approval.e2e.mjs

run_suite "M5 assets: local automatic, network approved, and the caps in between" \
  node deepblend/tests/composition/assets.e2e.mjs

run_suite "Workbench UI plane: closed route set, writes through the Host, client seat table (M4)" \
  node deepblend/tests/composition/ui-plane.e2e.mjs

run_suite "Image readiness: opt-in local check, explicit cost and safe failure" \
  node deepblend/tests/e2e/image-readiness-ui.e2e.mjs

run_suite "Workbench UI in a real browser: manage a project, refresh, cancel, no browser Blender (M4)" \
  node deepblend/tests/e2e/ui.e2e.mjs

run_suite "Standalone fullscreen workbench: its own route, the console's own bundle, refresh (M6)" \
  node deepblend/tests/e2e/workbench-page.e2e.mjs

run_suite "HTTP owner access: real DSH login, cross-origin refusal and protected native history" \
  node deepblend/tests/e2e/http-access.e2e.mjs

run_suite "Render selection: native profile, submitted revision, frame dimensions and encoded delivery" \
  node deepblend/tests/e2e/render-selection-ui.e2e.mjs

run_suite "Still delivery: real Blender and browser with unavailable video encoders" \
  node deepblend/tests/e2e/still-delivery-ui.e2e.mjs

run_suite "Motion preview: native playback, explicit save and lost-reply recovery" \
  node deepblend/tests/e2e/motion-preview-ui.e2e.mjs

run_suite "Motion frame audit: real intermediate clipping and complete preview evidence" \
  node deepblend/tests/blender-integration/motion-frame-audit.e2e.mjs

run_suite "Motion save guard: recompiled intermediate clipping and atomic recovery" \
  node deepblend/tests/blender-integration/motion-save-guard.e2e.mjs

run_suite "Speaker motion: complete visible selection, hidden construction tools and native save" \
  node deepblend/tests/e2e/speaker-motion-ui.e2e.mjs

run_suite "Imported model motion: fitted camera, saved framing and preserved source bundle" \
  node deepblend/tests/e2e/imported-motion-ui.e2e.mjs

run_suite "Preview PNG saving: native browser files, exact source, refusal, retry and narrow layout" \
  node deepblend/tests/e2e/png-download-ui.e2e.mjs

run_suite "First creation recovery: actual failures, lost reply, retry and immutable native output" \
  node deepblend/tests/e2e/creation-recovery-ui.e2e.mjs

run_suite "Photography editor: native camera and light edits, saved inspections and conditional restore" \
  node deepblend/tests/e2e/photography-ui.e2e.mjs

run_suite "Asset library in a real browser: upload, preview, apply and revision conflicts" \
  node deepblend/tests/e2e/asset-library.e2e.mjs

run_suite "Resource bundle upload: real files and directories, cancellation recovery, glTF/GLB/OBJ preview and apply" \
  node deepblend/tests/e2e/asset-bundle-upload.e2e.mjs

run_suite "Handled cup editor: real dimensions, refusals and revision reload" \
  node deepblend/tests/e2e/handled-cup-ui.e2e.mjs

run_suite "Material surface editor: UV drafts, native refusals, saved graph and real pixels" \
  node deepblend/tests/e2e/material-texture-ui.e2e.mjs

run_suite "Mesh UV projection: real editor save, native area and revision protection" \
  node deepblend/tests/e2e/mesh-uv-ui.e2e.mjs

run_suite "Paired timber UVs: draft render, one revision and reopened native geometry" \
  node deepblend/tests/e2e/timber-uv-ui.e2e.mjs

run_suite "Timber half laps: unsaved preview, bound confirmation and independent native readback" \
  node deepblend/tests/e2e/half-lap-ui.e2e.mjs

run_suite "Recipe versions: native UV defaults, gallery selection and historical project locks" \
  node deepblend/tests/e2e/recipe-version-ui.e2e.mjs

run_suite "Paired lamp dimensions: native walls, liner gap, neck, history and inspection camera" \
  node deepblend/tests/e2e/lamp-dimensions-native.e2e.mjs

run_suite "Lamp dimension workbench: native creation, coupled save, conflicts, reload and history" \
  node deepblend/tests/e2e/lamp-dimensions-ui.e2e.mjs

run_suite "Complete lamp placement: native23-member pose, actual support, continuation and atomic fault rejection" \
  node deepblend/tests/e2e/lamp-assembly-placement-native.e2e.mjs

run_suite "Complete lamp workbench: one placement,250 to230 continuation, source protection and mobile controls" \
  node deepblend/tests/e2e/lamp-assembly-placement-ui.e2e.mjs

run_suite "Calibrated complete views: native imported hierarchy, shifted lenses, roll and atomic refusal" \
  node deepblend/tests/blender-integration/camera-fit.e2e.mjs

run_suite "Complete view workbench: native23-member fit, preserved animation and exact refresh replay" \
  node deepblend/tests/e2e/camera-fit-ui.e2e.mjs

run_suite "Linked speaker dimensions: native assembly creation and historical project protection" \
  node deepblend/tests/e2e/linked-speaker-ui.e2e.mjs

run_suite "Existing assembly dimensions: native edits, preserved styles and conditional history restore" \
  node deepblend/tests/e2e/recipe-edit-ui.e2e.mjs

run_suite "Centered trivet spacing: native gallery creation, saved edits and relocated editable ZIP" \
  node deepblend/tests/e2e/trivet-spacing-ui.e2e.mjs

run_suite "Preview history: native attempts, source labels, editor comparison and restore" \
  node deepblend/tests/e2e/preview-history-ui.e2e.mjs

run_suite "Independent Host processes: native previews, protected indices and sheet rotation" \
  node deepblend/tests/blender-integration/artifact-concurrency.e2e.mjs

run_suite "Review history: independent native Hosts, immutable image pairs and latest QA" \
  node deepblend/tests/blender-integration/review-history.e2e.mjs

run_suite "Fixed-view inspection workbench: real images, revision history and cancellation" \
  node deepblend/tests/e2e/inspection-ui.e2e.mjs

run_suite "Selected poster delivery: dual products, dual entries, 8 verified ZIPs and relocated Blender reopen" \
  node deepblend/tests/e2e/selected-poster-delivery.e2e.mjs

echo ""
echo "══════════════════════════════════════════"
if [ "$failed" -eq 0 ]; then
  echo "DeepBlend acceptance suite: ALL SUITES PASSED"
  exit 0
fi
echo "DeepBlend acceptance suite: $failed suite(s) FAILED"
exit 1
