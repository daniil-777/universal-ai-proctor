# Surgical document walkthrough

The Cueveris homepage includes a fictional laparoscopic cholecystectomy case. Its three downloadable originals are the inputs to the browser reader. The one-click example and manual file picker use the same document engine. Downloaded files can be used offline once the app and required reader assets are available locally.

| Source | What to check |
| --- | --- |
| Operative teaching brief, two illustrated PDF pages | Six ordered phases. Page one requires phase two for phase three. Page two requires phase three for phase four. Each stage retains the original quotation. |
| Theatre observation card, a raster JPEG | Printed-text OCR reads the room, case reference, team pause and pending image review. |
| Specimen and handover, an AcroForm PDF | Five saved values retain their labels and source page. Count status is Reconciled. Review status is Awaiting faculty review. |

The documents describe a planned sequence and a training record. A viewer must inspect a recording and confirm observed stages independently.

## Sources and credits

The homepage hero is an original AI-generated simulation-lab illustration. The walkthrough records the working browser application. The source-document illustrations are credited below.

The case author used the safe cholecystectomy guidance for the anatomy review and the WHO checklist for the team pauses. The six-phase teaching sequence and all simulated entries were authored for this case. [SAGES multi-society guideline](https://www.sages.org/publications/guidelines/safe-cholecystectomy-multi-society-practice-guideline/) · [WHO surgical safety resources](https://www.who.int/teams/integrated-health-services/patient-safety/research/safe-surgery/tool-and-resources)

Both original source illustrations are courtesy of the National Institute of Diabetes and Digestive and Kidney Diseases, National Institutes of Health. [Theatre illustration](https://www.niddk.nih.gov/news/media-library/17890) · [Biliary anatomy illustration](https://www.niddk.nih.gov/news/media-library/18157)

## Reproduce the production

The finished H.264 film, English WebVTT, plain-text transcript and all three documents are in `frontend/src/assets/surgical-case/`. The player offers a nine-chapter menu and an English captions switch. The downloadable film includes embedded chapters, English subtitles and locally synthesized narration. A highlighted pointer follows the actual browser controls.

1. From the repository root, regenerate the documents and cover with `python3 videos/surgical-document-tour/source/make_documents.py` and `python3 videos/surgical-document-tour/source/make_poster.py`. The source requires Python, ReportLab, Pillow and Poppler's `pdftoppm`. The generator also writes source checksums.
2. Install the locked document and frontend dependencies. Build the frontend with the browser readers and start a production preview. Keep the server URL for the capture step.
3. Run `python3 videos/surgical-document-tour/narrate.py WORK MODEL.onnx VOICES.bin` with Kokoro ONNX, ONNX Runtime, NumPy and the English voices installed. The script uses the af_heart voice at speed 1.02. [Kokoro model](https://huggingface.co/hexgrad/Kokoro-82M) · [ONNX implementation](https://github.com/thewh1teagle/kokoro-onnx)
4. Run `node videos/surgical-document-tour/capture.mjs WORK PREVIEW_URL` with Chrome and FFmpeg installed. It downloads the displayed originals, runs the example, opens the cited PDF page, inspects the scan and saved fields, starts a new session, uploads the downloaded files and exports the result.
5. Run `python3 videos/surgical-document-tour/edit.py WORK`. The edit uses Pillow, FFmpeg and FFprobe. Rebuild the frontend to publish the finished media under content-hashed URLs.

The automated browser tests are in `frontend/tests/surgical-case.spec.ts`. Run `npm run test:documents --prefix frontend` against a fresh production build. The tests exercise real input bytes, the ordinary picker, evidenced prerequisites, playback, captions and a failed asset request.
