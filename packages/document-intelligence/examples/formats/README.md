# Optical inspection example documents

Open the files together in Cueveris to compare how the same operation is described in different formats. All wording, scan pixels and arrows were generated for this example.

| File | What to check in document review |
| --- | --- |
| [Mixed PDF](mixed-inspection-guide.pdf) | Page 1 contains selectable instructions. Page 2 is a raster scan. Page 3 combines a native sentence with a scanned insert. The two OCR passages cite their own page. |
| [Word work card](inspection-workcard.docx) | The second row attaches the lens and checks the lock mark. The embedded image adds two printed instructions with separate OCR evidence. |
| [PowerPoint flow](inspection-flow.pptx) | The first slide connects mounting the lens to inspecting its surface. The second slide saves the record. The visible order comes from the presentation's slide list. |
| [BPMN quality gate](quality-gate.bpmn) | Inspect the surface first. A visible scratch leads to replacement. The other branch packs the lens. Inspect the two named flows at the gateway. |
| [draw.io flow](inspection-flow.drawio) | The compressed diagram stores an explicit connection from mounting to inspection. |
| [Printed card](calibration-card.png) | The scan asks the operator to inspect the calibration label and record its serial number. Select either source line to inspect its location. |
| [Two-page TIFF](rotated-two-page.tif) | The second page stores its pixels sideways with an orientation tag. Both pages should show the calibration card upright. |

The Chrome integration test builds these examples and exercises the same extractor used by Cueveris. Run the command in the library directory with Chrome installed.

~~~sh
npm run test:formats:browser -- --write-examples
~~~
