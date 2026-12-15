// 저장하는 모든 사진(영수증, 경조사, 모임, 입금내역)을 줄여 저용량 포맷으로 바꾼다. 원본은 저장하지 않는다.
// 입금내역처럼 글자를 판독할 사진은 원본 file로 판독하고, 저장할 때만 이 함수를 쓴다.
// 사용: const { mime, base64 } = await shrinkImage(file); → uploadReceipt 요청
(function (root) {
  // 긴 변이 아니라 넓이로 제한해야 세로로 긴 영수증의 글자가 뭉개지지 않는다.
  const MAX_PIXELS = 1500000;
  const AVIF_ENCODER = 'https://cdn.jsdelivr.net/npm/@jsquash/avif@2.1.1/codec/enc/avif_enc.js';
  const AVIF_OPTIONS = {
    quality: 45, qualityAlpha: -1, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0, speed: 6, subsample: 1,
    chromaDeltaQ: false, sharpness: 0, tune: 0, enableSharpYUV: false, bitDepth: 8, lossless: false
  };
  let encoder;

  function targetSize(width, height) {
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  }

  // 브라우저에는 AVIF 저장 기능이 없어 인코더(약 3.4MB)를 첫 사진 등록 때만 받는다.
  // shortcut: 변환하는 동안 화면이 잠시 멈춘다. 오래된 휴대폰에서 불편하면 Web Worker로 옮긴다.
  async function toAvif(canvas) {
    encoder = encoder || import(AVIF_ENCODER).then(module => module.default());
    try {
      const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const bytes = (await encoder).encode(new Uint8Array(data.buffer), width, height, AVIF_OPTIONS);
      if (!bytes) throw new Error('AVIF 변환 결과가 없습니다.');
      return new Blob([bytes], { type: 'image/avif' });
    } catch (err) {
      encoder = null; // 일시적인 통신 오류면 다음 사진에서 다시 받는다
      throw err;
    }
  }

  // 지원하지 않는 포맷을 요청하면 브라우저가 PNG를 돌려주므로 type을 확인해야 한다.
  async function toNative(canvas) {
    for (const [type, quality] of [['image/webp', 0.5], ['image/jpeg', 0.6]]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
      if (blob && blob.type === type) return blob;
    }
    throw new Error('사진을 변환하지 못했습니다.');
  }

  async function shrinkImage(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (err) {
      throw new Error('열 수 없는 사진입니다. JPG나 PNG로 바꿔 다시 시도해 주세요.');
    }
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = targetSize(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const blob = await toAvif(canvas).catch(err => {
      console.warn('AVIF 변환 실패, 다른 포맷으로 저장합니다.', err);
      return toNative(canvas);
    });
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { mime: blob.type, base64: url.slice(url.indexOf(',') + 1), bytes: blob.size, width: canvas.width, height: canvas.height };
  }

  if (typeof module !== 'undefined') module.exports = { targetSize };
  else root.shrinkImage = shrinkImage;
})(this);
