import { CONFIG } from '../config.js';
import { adminCatalogError, validateImageUrl } from './catalog-model.js';

export const UPLOAD_LIMITS = Object.freeze({
  sourceBytes: 10 * 1024 * 1024,
  outputBytes: 300 * 1024,
  maxDimension: 1600,
  maxPixels: 50_000_000,
});
const aborted = (signal) => {
  if (signal?.aborted) throw adminCatalogError('upload-aborted');
};
export async function compressAdminImage(
  file,
  {
    signal,
    decode = (value) => createImageBitmap(value),
    createCanvas = () => document.createElement('canvas'),
  } = {},
) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw adminCatalogError('upload-type');
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > UPLOAD_LIMITS.sourceBytes)
    throw adminCatalogError('upload-size');
  aborted(signal);
  let bitmap;
  try {
    bitmap = await decode(file);
    aborted(signal);
    if (
      !Number.isInteger(bitmap.width) ||
      !Number.isInteger(bitmap.height) ||
      bitmap.width < 1 ||
      bitmap.height < 1 ||
      bitmap.width * bitmap.height > UPLOAD_LIMITS.maxPixels
    )
      throw adminCatalogError('upload-size');
    const canvas = createCanvas(),
      context = canvas.getContext('2d');
    if (!context) throw adminCatalogError('upload-failed');
    let scale = Math.min(1, UPLOAD_LIMITS.maxDimension / Math.max(bitmap.width, bitmap.height)),
      quality = 0.86;
    for (let attempt = 0; attempt < 20; attempt++) {
      aborted(signal);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp') throw adminCatalogError('upload-failed');
      if (blob.size <= UPLOAD_LIMITS.outputBytes) {
        aborted(signal);
        return blob;
      }
      if (quality > 0.46) quality -= 0.15;
      else {
        scale *= 0.8;
        quality = 0.71;
      }
    }
    throw adminCatalogError('upload-size');
  } finally {
    bitmap?.close?.();
  }
}
export async function uploadAdminImage(
  file,
  {
    configuration = CONFIG.cloudinary,
    onProgress = () => {},
    signal,
    decode,
    createCanvas,
    xhrFactory = () => new XMLHttpRequest(),
    formDataFactory = () => new FormData(),
  } = {},
) {
  const { cloudName, unsignedUploadPreset } = configuration;
  if (
    !/^[a-zA-Z0-9_-]{1,50}$/.test(cloudName || '') ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(unsignedUploadPreset || '')
  )
    throw adminCatalogError('cloudinary-config');
  const blob = await compressAdminImage(file, { signal, decode, createCanvas });
  aborted(signal);
  const form = formDataFactory();
  form.append('file', blob, 'image.webp');
  form.append('upload_preset', unsignedUploadPreset);
  return new Promise((resolve, reject) => {
    const xhr = xhrFactory();
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve(value);
    };
    const cancel = () => {
      xhr.abort();
      finish(adminCatalogError('upload-aborted'));
    };
    xhr.open(
      'POST',
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
    );
    xhr.timeout = 30000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress(Math.max(0, Math.min(100, Math.round((event.loaded / event.total) * 100))));
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        finish(adminCatalogError('upload-failed'));
        return;
      }
      try {
        const value = JSON.parse(xhr.responseText);
        if (typeof value.public_id !== 'string' || !/^[\w/-]{1,200}$/.test(value.public_id))
          throw adminCatalogError('upload-failed');
        const secure_url = validateImageUrl(value.secure_url, cloudName);
        onProgress(100);
        finish(null, { secure_url, public_id: value.public_id });
      } catch {
        finish(adminCatalogError('upload-failed'));
      }
    };
    xhr.onerror = () => finish(adminCatalogError('upload-failed'));
    xhr.ontimeout = () => finish(adminCatalogError('upload-failed'));
    xhr.onabort = () => finish(adminCatalogError('upload-aborted'));
    signal?.addEventListener('abort', cancel, { once: true });
    onProgress(0);
    if (signal?.aborted) {
      cancel();
      return;
    }
    xhr.send(form);
  });
}
