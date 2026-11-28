/** Scale once before OCR or local vision inference, keeping frame coordinates stable. */
export function frameImage(video: HTMLVideoElement): Promise<Blob> {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('Wait for a visible video frame.');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1080 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not read the current frame.');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The current frame could not be read.')), 'image/jpeg', .88));
}
