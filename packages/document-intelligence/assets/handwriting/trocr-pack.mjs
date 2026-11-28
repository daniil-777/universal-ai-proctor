/** Immutable release metadata shared by build-time provisioning and the browser decoder. */
export const TROCR_REVISION = '02bea33ca09a70e2e2d91140a7e6e1a729606a5b';
export const TROCR_FILES = [
  {
    file: 'encoder_model_quantized.onnx',
    upstream: 'onnx/encoder_model_quantized.onnx',
    bytes: 23082942,
    sha256: '2f29edbd925f8a49c9c7d1349895f960cf09d2efdc76fe23f957048d476e0d03',
  },
  {
    file: 'decoder_model_quantized.onnx',
    upstream: 'onnx/decoder_model_quantized.onnx',
    bytes: 40159904,
    sha256: '40166e4f975b3cecd24bb422db80eb06912777c8e8a56ab44f6bd771ec5df553',
  },
  {
    file: 'tokenizer.json',
    upstream: 'tokenizer.json',
    bytes: 4494727,
    sha256: '68bcb5468c854362a615f3d2ff6a5e4091a85f4c8198993ed9a30afe0b143737',
  },
];
