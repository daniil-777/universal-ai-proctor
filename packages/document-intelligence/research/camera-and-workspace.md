# From a camera page to a video stage

Cueveris accepts a camera frame as a local file. The page passes through the same byte hashing, OCR, source citations, stage extraction and review path as an uploaded photo. Each accepted shot retains its capture filename and its own source record. The operator can open the source, correct a reading and inspect how a stage was inferred.

## Capture and review

| Decision | Implementation and rationale |
| --- | --- |
| Ask for a camera when the operator selects **Scan pages** | Request only video with an ideal environment-facing camera and ideal 2560 × 1920 resolution. Soft constraints permit a device with another resolution or a single front camera. |
| Keep the whole frame | The viewfinder uses object-fit contain. Canvas captures the intrinsic video dimensions and limits the long edge to 2560 pixels. Encode the shot as JPEG at quality 0.94. The corner marks are visual guides. |
| Let the operator control what enters the guide | **Take photo** previews a single shot and releases the stream. **Retake** discards it. **Keep and scan next** queues one photo. **Read pages** submits the selected files together. A file picker also accepts an existing document photo. |
| Preserve camera ownership | The document dialog stops each track it acquires on preview, cancellation, tab hiding and unmount. A permission result received after dismissal is released immediately. When a guidance video already uses a camera, the reader offers an existing photo. A screen share with a reported display surface can continue alongside document capture. |
| Recover from unavailable capture | Browser permission, busy-device and missing-device errors lead to a retry or photo picker. The fallback uses the HTML environment capture hint where appropriate. Platform file pickers decide how to present it. |

The W3C media capture specification defines secure context restrictions, track life cycles, capabilities and constraints. Its HTML Media Capture Recommendation defines the file capture hint for a preferred camera direction. [Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/) · [HTML Media Capture](https://www.w3.org/TR/html-media-capture/).

## Showing what the reader did

The worker emits file and page reads, OCR, completed evidence extraction, graph construction and final stage IDs and titles. The React hook records observed events independently of render timing. Quick native-text imports can finish between paints and still show the final processing history. The history includes OCR only if the worker ran it. The final result supplies the accepted source names, page and block counts, partial failures and current guide stage titles. A canceled job keeps the preceding guide intact.

The stage outline reports source-based readiness and manual confirmations. A video-frame suggestion has its own method, supporting cue and timestamp. An operator decides whether to confirm that stage. Timeline playback only counts confirmations up to the current video time.

The camera modal contains keyboard focus and restores it on dismissal. A polite status announces progress and completion. Decorative transitions run only when the operating system permits motion. Stages remain intelligible from text and state labels with animations disabled. [WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) · [WAI status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) · [WAI reduced-motion technique C39](https://www.w3.org/WAI/WCAG22/Techniques/css/C39).

## Reproduction

From `guidance-app/frontend`, run the production build and then `npm run test:documents -- document-camera.spec.ts`. The Playwright suite uses installed Google Chrome. A browser canvas draws two synthetic, labeled packing cards. The test encodes them as Y4M and feeds the file into Chrome's native virtual-camera device. Camera constraints, intrinsic video capture, canvas JPEG encoding, local WASM OCR and graph construction all run in the browser. A separate permission-denial case and a delayed-permission fixture exercise adverse browser outcomes. The tests reject external network requests and document writes to an API.

A physical-camera acceptance pass should include a close-up and full-page photo from the intended Android and iOS devices, text near the page edges, device rotation, a permission denial, focus on glossy paper, and a camera already occupied by a guidance session. Record device, browser, resolution, temperature, OCR error rate and wall-clock time. The synthetic desktop feed provides a repeatable integration measurement. It does not measure autofocus, lens distortion, glare, hand movement or sustained mobile power use.

## Observed browser results

The production UI and library ran together on an Apple M3 Pro with 36 GB of memory and Google Chrome 158.0.8127.88. The seven camera and document browser tests completed in 32.3 seconds. Browser tests used a local preview, disconnected application APIs and same-origin model assets.

| Scenario | Observed outcome |
| --- | --- |
| Capture, retake, add another page, then read | Three native video acquisitions across the capture and retake sequence. All requested environment-facing video without audio. All three tracks ended. |
| Two 960 × 540 synthetic camera cards | Four OCR evidence blocks, two distinct sources and both expected guide titles. The button click through the completed React receipt took 1,523 ms on one run. |
| Live camera already used for video guidance | The scanner presented the existing-photo fallback. Exactly one original video track remained live after the scanner closed. |
| Permission denied and permission granted after dismissal | The phone-sized dialog offered the device photo picker, returned keyboard focus on Escape, and released the late stream immediately. The fallback photo went through real local OCR. |
| Reduced motion and responsive layout | The tested modal and receipt had no active CSS animation with reduced motion enabled. The application had no horizontal overflow at 375, 768 or 1440 CSS pixels. The compact receipt uses short visible operation names and full accessible names. |
| Cancellation and mixed uploads | A deliberately held OCR asset made cancellation repeatable. The prior guide survived. A valid file and a corrupt binary produced a partial receipt with separate outcomes. An empty file produced a failed receipt and retained the previous guide. Native-only reading omitted the OCR step. |
| Browser traffic | The tests recorded zero external requests, document writes to application APIs, or uncaught page errors. |

The implementation was revised after a production Chrome run exposed a portal timing issue. Camera acquisition now waits for the actual video element to attach. A layout inspection also led to shorter operation labels in narrow receipts. The camera card timing is a single integration observation and includes the local worker, OCR, graph construction and React rendering. It excludes the operator's time taking and reviewing photos.

Playwright saves these screenshots beneath `frontend/test-results/documents/` when the documented project command runs. An output path override changes the parent directory. The capture fixture uses an artificial camera feed with original process-card artwork.

| Screenshot | Path relative to the Playwright output directory |
| --- | --- |
| Captured second page before submitting | `document-camera-Chrome-cam-b8672--builds-a-cited-stage-guide/capture-review-desktop.png` |
| Both read pages and stage titles | `document-camera-Chrome-cam-b8672--builds-a-cited-stage-guide/camera-import-audit.png` |
| Stage outline with source-backed details | `document-camera-Chrome-cam-b8672--builds-a-cited-stage-guide/captured-stage-guide.png` |
| Compact phone receipt | `document-camera-phone-came-4344e-al-and-a-persistent-receipt/phone-import-receipt.png` |
| Existing video with a frame-based suggestion | `document-import-local-vide-a1094-isites-citations-and-export/desktop-guide.png` (generated by the complete document test suite) |

An additional axe-core 4.14.1 run checked the camera modal, narrow import receipt and stage workspace with WCAG A/AA rules. The final component checks reported zero violations in the tested light and dark views. An earlier run exposed temporarily low text contrast during simultaneous opacity animations. The finished UI animates position while preserving text opacity. The keyboard, focus restoration, reduced motion and camera cleanup assertions run independently of the automated accessibility scan.

## Camera-free HTTP and operator-labelled reference photos

A regression also runs Chrome against a reserved test hostname mapped to a loopback HTTP server. Chrome reported an insecure context, unavailable live camera access and unavailable SubtleCrypto. The device photo picker still passed a real image through local OCR. Its exported source ID matched Node's SHA-256 digest, and the operator added a new source-backed reading. Production code uses the native UUID generator when present and securely random UUID v4 bytes for ordinary LAN HTTP. The fallback test exercised the browser's actual origin rules without stubbing these APIs.

The stage workspace also accepts optional reference photos for the currently selected stage. The operator sees how many photos are assigned per stage and can remove a stage's references or clear the set. Changing the comparison inputs clears the displayed frame suggestion. A tab-local browser regression assigned two distinct synthetic geometric patterns to stages, removed one, rejected a malformed file, then reassigned it. With generative vision disabled, an unlabelled VP8 WebM of one of the patterns produced the expected **Reference photo** suggestion. After clearing all references the same held frame produced no suggestion. This verifies an appearance comparison on a controlled scene. Accuracy on new viewpoints, lighting or visually similar equipment requires measurements on representative recordings.

In the expanded production suite, all six camera and reference-photo cases and the three existing document/video cases passed, with zero external requests, document API writes or uncaught page errors in the instrumented flows. The two-card OCR receipt took 1,370 ms on this repeat run (1,523 ms in the earlier run). The two UUID-specific tests and five existing client API tests also passed.

The nine-test production run completed in 49.4 seconds. A further two-tab regression took 4.7 seconds and verified that an identical guide in another tab had an empty reference list. The reference-photo disclosure passed the same automated accessibility rules. Playwright's figure for the unlabelled frame, its match and both labelled stages is `document-camera-stage-refe-866f6--video-frame-within-the-tab/unlabelled-reference-match.png` under the test output directory.
