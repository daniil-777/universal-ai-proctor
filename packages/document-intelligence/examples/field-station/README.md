# Dispatch release

Import the filled PDF and the CSV together. Both files refer to scanning and labelling the same carton. The PDF supplies the prerequisite and four filled fields. The CSV adds the actions, tools and acceptance criteria.

Open the PDF in the source inspector and expand **Document fields**. Selecting **000042** takes you to the filled widget. The station zone uses a label supplied by the form author. Export the guide to see the original values, two source references and all stage evidence. The accompanying packing video in the label-station example contains the two visible stage cues.

The fixture generator creates a standards-based PDF AcroForm with synthetic records. Run `node generate.mjs` in this directory to regenerate it.
