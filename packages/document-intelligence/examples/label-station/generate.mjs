/** Rebuild the original synthetic scan and optional four-second screen recording. */
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const directory = fileURLToPath(new URL('.', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'cueveris-label-'));
function card(title, line, accent) {
  const canvas = createCanvas(900, 480);
  const c = canvas.getContext('2d');
  c.fillStyle = '#faf9f6'; c.fillRect(0, 0, 900, 480);
  c.fillStyle = accent; c.fillRect(0, 0, 18, 480);
  c.fillStyle = '#22292a'; c.font = 'bold 32px sans-serif'; c.fillText('Receiving desk', 64, 90);
  c.font = 'bold 49px sans-serif'; c.fillText(title, 64, 224);
  c.font = '28px sans-serif'; c.fillText(line, 64, 298);
  return canvas.toBuffer('image/png');
}
const blue = card('Scan blue barcode', 'Scan the blue barcode on the carton.', '#185f86');
const green = card('Attach green label', 'Attach the green label to the carton.', '#22784b');
writeFileSync(path.join(directory, 'station-card.png'), blue);
if (process.argv.includes('--video')) {
  writeFileSync(path.join(scratch, 'a.png'), blue);
  writeFileSync(path.join(scratch, 'b.png'), green);
  execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y','-loop','1','-t','2','-i',path.join(scratch,'a.png'),'-loop','1','-t','2','-i',path.join(scratch,'b.png'),
    '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0,fps=8,format=yuv420p','-c:v','libvpx-vp9','-threads','2',path.join(directory,'stations.webm')]);
}
