# Cueveris workflow film

The homepage introduces the general path from raw documents to a stage guide, video matching, on-screen guidance and an evidence report. All paper textures, hardware models, video content and report graphics in this film are original illustrations. The moving reference tile keeps the example independent of any industry. The film uses the project’s existing Inter and DejaVu fonts.

## Rebuild

From the repository root, use Python 3.11 or later with Pillow, Blender 4.3 or later and FFmpeg with libx264. The work directory contains intermediate transparent render plates.

```sh
python3 videos/workflow-overview/prepare.py /tmp/cueveris-workflow-art
blender --background --factory-startup --python-exit-code 1 --python videos/workflow-overview/render_objects.py -- /tmp/cueveris-workflow-art
python3 videos/workflow-overview/compose.py /tmp/cueveris-workflow-art
```

The compositor writes the desktop film, mobile film and responsive stills for all five chapters to `frontend/src/assets/workflow-overview`. For a quick framing check, add `--proof` to the final command. The same `chapters.json` file supplies seek points to the encoder and player.

The homepage plays the muted film once while visible, and holds on the report. Visitors can inspect any chapter using the buttons or arrow keys. Reduced-motion and data-saving preferences open a static chapter view with explicit playback available.
