# Receiving desk example

These four files are original synthetic examples. Open `work-instruction.md` and `packing-record.csv` together in Cueveris. Both describe attaching the green label. The instruction adds a hard prerequisite and the CSV adds a tool and objective. Importing them in either order yields two stages.

Open `stations.webm` as the local recording. Check the first frame. The blue-barcode text suggests the scanning stage. At two seconds the display changes to the green-label instruction. The overlay is a stage cue. Confirm the work manually only if your observation supports it. Open `station-card.png` as an additional source to try printed recognition and inspect its bounding boxes.

To regenerate the media, run `node examples/label-station/generate.mjs --video` from the library directory with FFmpeg installed. With a local llama.cpp reader loaded, `node examples/label-station/test-local-model.mjs` prints the passage selection, figure description and candidate stage with wall-clock timings.
