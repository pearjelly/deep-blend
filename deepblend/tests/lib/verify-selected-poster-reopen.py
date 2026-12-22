"""Independent Blender verification, light edit, save-as, and second reopen for v0.42 selected poster B packages.

Usage (via Blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python ... --):
  --mode inspect --kind lamp|speaker --blend PATH --output JSON [--before-blend PATH] [--expected-dim-mm FLOAT]
  --mode edit-light --kind lamp|speaker --blend PATH --resaved PATH --output JSON [--before-blend PATH] [--expected-dim-mm FLOAT] [--light-factor 1.1]
  --mode verify-resaved --kind lamp|speaker --blend PATH --edit-report JSON --output JSON [--expected-dim-mm FLOAT]

Never modifies the input ZIP or source .blend checkpoint.
"""
import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def vec(v):
    return [float(x) for x in v]


def mat_rows(m):
    return [[float(x) for x in row] for row in m]


def open_blend(path):
    bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()


def db_objects():
    return {
        obj.name.removeprefix('db_entity__'): obj
        for obj in bpy.data.objects
        if obj.name.startswith('db_entity__')
    }


def eval_local_and_world_bounds(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    if mesh is None:
        return None
    try:
        if len(mesh.vertices) == 0:
            return None
        local_pts = [v.co.copy() for v in mesh.vertices]
        world_pts = [evaluated.matrix_world @ v.co for v in mesh.vertices]
        local_dims = [
            (max(p[i] for p in local_pts) - min(p[i] for p in local_pts)) * 1000.0
            for i in range(3)
        ]
        world_dims = [
            (max(p[i] for p in world_pts) - min(p[i] for p in world_pts)) * 1000.0
            for i in range(3)
        ]
        outer_diam = 2000.0 * max(math.hypot(p.x, p.y) for p in local_pts)
        return {
            'vertices': len(mesh.vertices),
            'polygons': len(mesh.polygons),
            'localDimensionsMm': local_dims,
            'worldDimensionsMm': world_dims,
            'outerDiameterMm': outer_diam,
            'worldLocation': vec(evaluated.matrix_world.translation),
            'worldMatrix': mat_rows(evaluated.matrix_world),
        }
    finally:
        evaluated.to_mesh_clear()


def camera_snapshot(scene, depsgraph, camera_id='hero'):
    matches = [
        obj for obj in scene.objects
        if obj.type == 'CAMERA' and obj.get('deepblend_id') == camera_id
    ]
    if len(matches) != 1:
        raise RuntimeError(f'Expected exactly 1 camera with deepblend_id={camera_id}, found {len(matches)}')
    cam = matches[0].evaluated_get(depsgraph)
    data = cam.data
    return {
        'name': cam.name,
        'cameraId': camera_id,
        'isActive': scene.camera is not None and scene.camera.name == cam.name,
        'type': data.type,
        'lens': float(data.lens),
        'sensorWidth': float(data.sensor_width),
        'sensorHeight': float(data.sensor_height),
        'shift': [float(data.shift_x), float(data.shift_y)],
        'clip': [float(data.clip_start), float(data.clip_end)],
        'matrixWorld': mat_rows(cam.matrix_world),
        'resolution': [int(scene.render.resolution_x), int(scene.render.resolution_y)],
        'samples': int(scene.cycles.samples),
        'viewTransform': str(scene.view_settings.view_transform),
    }


def lights_snapshot(scene):
    rows = []
    for obj in sorted(scene.objects, key=lambda o: o.name):
        if obj.type != 'LIGHT':
            continue
        rows.append({
            'name': obj.name,
            'lightId': obj.get('deepblend_id') or obj.name.removeprefix('db_light__'),
            'type': obj.data.type,
            'energy': float(obj.data.energy),
            'color': [float(c) for c in obj.data.color],
            'location': vec(obj.location),
        })
    return rows


def collect_facts(path, kind):
    open_blend(path)
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objs = db_objects()
    facts = {
        'blenderVersion': bpy.app.version_string,
        'kind': kind,
        'frame': int(scene.frame_current),
        'entityCount': len(objs),
        'entityIds': sorted(objs.keys()),
        'camera': camera_snapshot(scene, depsgraph, 'hero'),
        'lights': lights_snapshot(scene),
        'objects': {},
    }
    if kind == 'lamp':
        expected_ids = [
            'shade-shell', 'shade-enamel-lining', 'weighted-base', 'base-felt-foot',
            'base-lower-reveal', 'mast-socket', 'mast-socket-collar', 'upright-mast',
            'hinge-body', 'hinge-front-cap', 'hinge-rear-cap', 'hinge-fine-ring',
            'hinge-centre-pin', 'swept-upper-arm', 'shade-neck-collar', 'shade-neck-rim',
            'bulb-socket', 'opal-bulb', 'control-recess', 'dimmer-dial',
            'dimmer-position-mark', 'rear-cable-grommet', 'fabric-power-cable', 'studio-floor',
        ]
        missing = [eid for eid in expected_ids if eid not in objs]
        if missing:
            raise RuntimeError(f'Lamp missing entities: {missing}')
        for eid in ['shade-shell', 'shade-enamel-lining', 'shade-neck-collar', 'shade-neck-rim',
                    'bulb-socket', 'opal-bulb', 'upright-mast', 'weighted-base', 'swept-upper-arm']:
            facts['objects'][eid] = eval_local_and_world_bounds(objs[eid], depsgraph)
        facts['primaryDimensionMm'] = facts['objects']['shade-shell']['outerDiameterMm']
        facts['linerOuterDiameterMm'] = facts['objects']['shade-enamel-lining']['outerDiameterMm']
    elif kind == 'speaker':
        if len(objs) != 111:
            raise RuntimeError(f'Speaker expected 111 entities, got {len(objs)}')
        for eid in ['cabinet-shell', 'front-baffle', 'front-gasket', 'rear-service-panel', 'rear-panel-gasket',
                    'grille-metal-rim', 'grille-highlight-lip', 'driver-cone', 'driver-dust-dome',
                    'volume-knob', 'control-module', 'foot-l-f', 'foot-r-f', 'foot-l-b', 'foot-r-b']:
            if eid not in objs:
                raise RuntimeError(f'Speaker missing entity: {eid}')
            facts['objects'][eid] = eval_local_and_world_bounds(objs[eid], depsgraph)
        facts['primaryDimensionMm'] = facts['objects']['cabinet-shell']['worldDimensionsMm'][0]
    else:
        raise ValueError(f'Unsupported kind: {kind}')
    return facts


def max_vec_diff(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def compare_with_before(facts, before, kind):
    issues = []
    if kind == 'lamp':
        if facts['objects']['shade-enamel-lining']['outerDiameterMm'] >= before['objects']['shade-enamel-lining']['outerDiameterMm'] - 1.0:
            issues.append(
                f"shade-enamel-lining did not shrink with shade-shell: before={before['objects']['shade-enamel-lining']['outerDiameterMm']:.3f}, after={facts['objects']['shade-enamel-lining']['outerDiameterMm']:.3f}"
            )
        for fixed_id in ['shade-neck-collar', 'shade-neck-rim', 'bulb-socket', 'opal-bulb', 'upright-mast', 'weighted-base']:
            pos_diff = max_vec_diff(
                facts['objects'][fixed_id]['worldLocation'],
                before['objects'][fixed_id]['worldLocation'],
            )
            if pos_diff > 1e-5:
                issues.append(f'{fixed_id} moved unexpectedly by {pos_diff:.6f} m')
            dim_diff = max_vec_diff(
                facts['objects'][fixed_id]['worldDimensionsMm'],
                before['objects'][fixed_id]['worldDimensionsMm'],
            )
            if dim_diff > 0.05:
                issues.append(f'{fixed_id} changed dimensions unexpectedly by {dim_diff:.4f} mm')
        return {
            'shadeDiameterBeforeMm': before['primaryDimensionMm'],
            'shadeDiameterAfterMm': facts['primaryDimensionMm'],
            'linerDiameterBeforeMm': before['linerOuterDiameterMm'],
            'linerDiameterAfterMm': facts['linerOuterDiameterMm'],
            'neckCollarShiftM': max_vec_diff(facts['objects']['shade-neck-collar']['worldLocation'], before['objects']['shade-neck-collar']['worldLocation']),
            'opalBulbShiftM': max_vec_diff(facts['objects']['opal-bulb']['worldLocation'], before['objects']['opal-bulb']['worldLocation']),
            'issues': issues,
        }
    else:
        before_w = before['primaryDimensionMm']
        after_w = facts['primaryDimensionMm']
        delta_w_mm = after_w - before_w
        # Cover plates / baffles follow cabinet width
        plate_deltas = {}
        for eid in ['front-baffle', 'front-gasket', 'rear-service-panel', 'rear-panel-gasket']:
            bw = before['objects'][eid]['worldDimensionsMm'][0]
            aw = facts['objects'][eid]['worldDimensionsMm'][0]
            plate_deltas[eid] = {'beforeMm': bw, 'afterMm': aw, 'deltaMm': aw - bw}
            if abs((aw - bw) - delta_w_mm) > 0.15:
                issues.append(f'{eid} width delta {aw - bw:.3f} mm != cabinet delta {delta_w_mm:.3f} mm')
        # Cabinet Y/Z stay fixed
        for axis, label in [(1, 'Y'), (2, 'Z')]:
            dyz = abs(facts['objects']['cabinet-shell']['worldDimensionsMm'][axis] - before['objects']['cabinet-shell']['worldDimensionsMm'][axis])
            if dyz > 0.05:
                issues.append(f'cabinet-shell {label} changed by {dyz:.4f} mm')
        # Grille/driver/knob/feet move with edges while self dimensions remain constant
        moved_parts = {}
        for eid, sign in [
            ('grille-metal-rim', -0.5),
            ('grille-highlight-lip', -0.5),
            ('driver-cone', -0.5),
            ('driver-dust-dome', -0.5),
            ('volume-knob', 0.5),
            ('control-module', 0.5),
            ('foot-l-f', -0.5),
            ('foot-r-f', 0.5),
        ]:
            dx_mm = (facts['objects'][eid]['worldLocation'][0] - before['objects'][eid]['worldLocation'][0]) * 1000.0
            expected_dx_mm = delta_w_mm * sign
            self_diff_mm = max_vec_diff(
                facts['objects'][eid]['localDimensionsMm'],
                before['objects'][eid]['localDimensionsMm'],
            )
            moved_parts[eid] = {'dxMm': dx_mm, 'expectedDxMm': expected_dx_mm, 'selfDimensionDiffMm': self_diff_mm}
            if abs(dx_mm - expected_dx_mm) > 0.05:
                issues.append(f'{eid} X shift {dx_mm:.3f} mm != expected {expected_dx_mm:.3f} mm')
            if self_diff_mm > 0.05:
                issues.append(f'{eid} self dimensions changed by {self_diff_mm:.4f} mm')
        return {
            'cabinetWidthBeforeMm': before_w,
            'cabinetWidthAfterMm': after_w,
            'deltaWidthMm': delta_w_mm,
            'plateDeltas': plate_deltas,
            'movedParts': moved_parts,
            'issues': issues,
        }


def validate_facts(facts, expected_dim_mm, before_diff):
    issues = []
    if expected_dim_mm is not None:
        err = abs(facts['primaryDimensionMm'] - expected_dim_mm)
        if err > 0.15:
            issues.append(f"Primary dimension {facts['primaryDimensionMm']:.3f} mm != expected {expected_dim_mm:.3f} mm (err={err:.3f})")
    if before_diff:
        issues.extend(before_diff.get('issues', []))
    if not facts['lights']:
        issues.append('Scene contains no lights')
    if not facts['camera']['isActive']:
        issues.append('hero camera is not the active scene camera')
    return issues


def main():
    argv = sys.argv[sys.argv.index('--') + 1:]
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', required=True, choices=['inspect', 'edit-light', 'verify-resaved'])
    parser.add_argument('--kind', required=True, choices=['lamp', 'speaker'])
    parser.add_argument('--blend', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--before-blend')
    parser.add_argument('--resaved')
    parser.add_argument('--edit-report')
    parser.add_argument('--expected-dim-mm', type=float)
    parser.add_argument('--light-factor', type=float, default=1.1)
    args = parser.parse_args(argv)

    blend_path = Path(args.blend).resolve()
    source_sha_before = sha256_file(blend_path)
    facts = collect_facts(blend_path, args.kind)
    before_diff = None
    before_sha = None
    if args.before_blend:
        before_path = Path(args.before_blend).resolve()
        before_sha = sha256_file(before_path)
        before_facts = collect_facts(before_path, args.kind)
        before_diff = compare_with_before(facts, before_facts, args.kind)
        # Re-open target blend so edits operate on the target file.
        open_blend(blend_path)
    issues = validate_facts(facts, args.expected_dim_mm, before_diff)

    report = {
        'mode': args.mode,
        'kind': args.kind,
        'blendPath': str(blend_path),
        'sourceSha256Before': source_sha_before,
        'beforeBlendSha256': before_sha,
        'facts': facts,
        'beforeComparison': before_diff,
        'issues': issues,
    }

    if args.mode == 'edit-light':
        if not args.resaved:
            raise ValueError('--resaved is required for edit-light mode')
        resaved_path = Path(args.resaved).resolve()
        resaved_path.parent.mkdir(parents=True, exist_ok=True)
        # Ensure target blend is open cleanly.
        open_blend(blend_path)
        scene = bpy.context.scene
        nonzero = [
            obj for obj in sorted(scene.objects, key=lambda o: o.name)
            if obj.type == 'LIGHT' and float(obj.data.energy) > 0.0
        ]
        if not nonzero:
            raise RuntimeError('No non-zero energy light found to edit')
        target = nonzero[0]
        original_energy = float(target.data.energy)
        target_energy = original_energy * args.light_factor
        target.data.energy = target_energy
        bpy.context.view_layer.update()
        bpy.ops.wm.save_as_mainfile(filepath=str(resaved_path), copy=True)
        source_sha_after = sha256_file(blend_path)
        if source_sha_after != source_sha_before:
            issues.append('Original source .blend SHA-256 changed during save-as!')
        report['lightEdit'] = {
            'lightName': target.name,
            'lightId': target.get('deepblend_id') or target.name.removeprefix('db_light__'),
            'lightType': target.data.type,
            'originalEnergy': original_energy,
            'factor': args.light_factor,
            'newEnergy': target_energy,
            'resavedPath': str(resaved_path),
            'resavedSha256': sha256_file(resaved_path),
            'sourceUnchanged': source_sha_after == source_sha_before,
        }
        report['sourceSha256After'] = source_sha_after

    elif args.mode == 'verify-resaved':
        if not args.edit_report:
            raise ValueError('--edit-report is required for verify-resaved mode')
        prior = json.loads(Path(args.edit_report).read_text(encoding='utf-8'))
        edit = prior['lightEdit']
        if sha256_file(Path(prior['blendPath'])) != prior['sourceSha256Before']:
            issues.append('Original extracted .blend changed before second reopen')
        if sha256_file(blend_path) != edit['resavedSha256']:
            issues.append('Resaved .blend SHA-256 changed before second reopen')
        by_name = {l['name']: l for l in facts['lights']}
        actual = by_name.get(edit['lightName'])
        if actual is None:
            issues.append(f"Edited light {edit['lightName']} missing after reopen")
        else:
            rel_err = abs(actual['energy'] - edit['newEnergy']) / max(abs(edit['newEnergy']), 1e-9)
            if rel_err > 1e-5:
                issues.append(f"Edited light energy mismatch: got {actual['energy']}, expected {edit['newEnergy']}")
        # Verify all other lights stayed unchanged
        prior_lights = {l['name']: l for l in prior['facts']['lights']}
        for name, old_light in prior_lights.items():
            if name == edit['lightName']:
                continue
            cur = by_name.get(name)
            if cur is None:
                issues.append(f'Unedited light {name} missing after reopen')
            elif abs(cur['energy'] - old_light['energy']) > 1e-5:
                issues.append(f"Unedited light {name} energy changed: {old_light['energy']} -> {cur['energy']}")
        # Verify geometry & camera preserved
        if facts['entityCount'] != prior['facts']['entityCount']:
            issues.append(f"Entity count changed: {prior['facts']['entityCount']} -> {facts['entityCount']}")
        if abs(facts['primaryDimensionMm'] - prior['facts']['primaryDimensionMm']) > 0.01:
            issues.append(f"Primary dimension drifted after save-as: {prior['facts']['primaryDimensionMm']} -> {facts['primaryDimensionMm']}")
        if abs(facts['camera']['lens'] - prior['facts']['camera']['lens']) > 1e-5:
            issues.append('Camera lens drifted after save-as')
        if max(abs(a - b) for ra, rb in zip(facts['camera']['matrixWorld'], prior['facts']['camera']['matrixWorld']) for a, b in zip(ra, rb)) > 1e-5:
            issues.append('Camera transform drifted after save-as')
        report['verifyResaved'] = {
            'editedLightName': edit['lightName'],
            'originalEnergy': edit['originalEnergy'],
            'expectedEnergy': edit['newEnergy'],
            'actualEnergy': actual['energy'] if actual else None,
            'sourceStillUnchanged': sha256_file(Path(prior['blendPath'])) == prior['sourceSha256Before'],
            'geometryPreserved': facts['entityCount'] == prior['facts']['entityCount'],
            'cameraPreserved': facts['camera']['lens'] == prior['facts']['camera']['lens'],
        }

    report['sourceSha256After'] = sha256_file(blend_path)
    report['ok'] = len(issues) == 0
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f"SELECTED_POSTER_REOPEN mode={args.mode} kind={args.kind} ok={report['ok']} primaryMm={facts['primaryDimensionMm']:.3f} lights={len(facts['lights'])} issues={len(issues)}")
    if issues:
        for issue in issues:
            print(f'ISSUE: {issue}', file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
