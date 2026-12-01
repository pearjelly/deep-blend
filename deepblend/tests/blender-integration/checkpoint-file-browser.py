"""Check that a generated Blender checkpoint can travel without its file browser paths."""

import os
import sys

import bpy


checkpoint, = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.open_mainfile(filepath=checkpoint)

for screen in bpy.data.screens:
    for area in screen.areas:
        for space in area.spaces:
            if space.type == "FILE_BROWSER" and space.params is not None:
                directory = os.fsdecode(space.params.directory)
                assert directory.startswith("//") or not os.path.isabs(directory), (
                    f"Checkpoint saved an absolute file browser directory on {screen.name}"
                )

print("Checkpoint file browser directories are portable")
