// Original reproducible fixtures. Install the package development dependencies first.
import { createCanvas } from '@napi-rs/canvas';
import { writeFile } from 'node:fs/promises';

const flow = createCanvas(500, 450),
  g = flow.getContext('2d');
g.fillStyle = 'white';
g.fillRect(0, 0, 500, 450);
g.fillStyle = '#141414';
g.textAlign = 'center';
g.font = 'bold 31px sans-serif';
for (const [index, title] of ['Apply the label', 'Seal the carton', 'Fold the carton'].entries()) {
  const y = 73 + index * 145;
  g.fillText(title, 250, y);
  if (index < 2) {
    g.strokeStyle = '#202020';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(250, y + 101);
    g.lineTo(250, y + 20);
    g.stroke();
    g.fillStyle = '#141414';
    g.beginPath();
    g.moveTo(250, y + 18);
    g.lineTo(241, y + 34);
    g.lineTo(259, y + 34);
    g.closePath();
    g.fill();
  }
}
await writeFile(new URL('upward-packing-flow.png', import.meta.url), flow.toBuffer('image/png'));

const note = createCanvas(640, 175),
  n = note.getContext('2d');
n.fillStyle = '#faf9f5';
n.fillRect(0, 0, 640, 175);
n.translate(28, 45);
n.rotate(-0.022);
n.font = '32px "Bradley Hand", cursive';
n.fillStyle = '#232a38';
n.fillText('Fold the carton', 0, 5);
n.fillText('Seal the box', 3, 56);
n.fillText('Check the label', 0, 112);
await writeFile(new URL('packing-note.png', import.meta.url), note.toBuffer('image/png'));
