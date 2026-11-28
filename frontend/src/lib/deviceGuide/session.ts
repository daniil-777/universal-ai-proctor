export type Confirmation = {stageId: string; seconds: number | null; at: string; kind: 'operator'};
export interface DeviceSessionSnapshot {
  revision: number;
  file: File | null;
  media: string;
  selected: string;
  confirmations: Confirmation[];
  reviewed: string[];
  accepted: string[];
  seconds: number;
}
export function sourcePart(name: string) {
  if (/\.(?:pptx|odp)$/i.test(name)) return 'slide';
  if (/\.(?:xlsx|ods)$/i.test(name)) return 'sheet';
  if (/\.(?:drawio|bpmn)$/i.test(name)) return 'diagram';
  if (/\.(?:pdf|png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?)$/i.test(name)) return 'page';
  return 'section';
}
