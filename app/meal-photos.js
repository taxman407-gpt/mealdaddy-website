import { preparePrivateImage } from './private-image.js?v=20261004-1';
import { photoValidationMessage } from './entry-reliability.js?v=20261204-release-1';

export const maxMealPhotos = 4;
export function mealPhotoPaths(estimate = {}) {
  return [...new Set([estimate?.photo_path, ...(Array.isArray(estimate?.photo_paths) ? estimate.photo_paths : [])]
    .filter(path => typeof path === 'string' && path && path !== estimate?.after_photo_path))];
}
/** Photo roles belong to this meal even when restoring an earlier nutrition basis. */
export function withAfterPhoto(estimate, path) {
  const result = { ...estimate, after_photo_path: path };
  const paths = mealPhotoPaths(result);
  delete result.photo_path;
  delete result.photo_paths;
  if (paths.length) Object.assign(result, { photo_path: paths[0], photo_paths: paths });
  if (result.leftover_adjustment?.original_estimate) {
    result.leftover_adjustment = { ...result.leftover_adjustment,
      original_estimate: withAfterPhoto(result.leftover_adjustment.original_estimate, path) };
  }
  if (result.saved_portion_basis?.estimate) {
    result.saved_portion_basis = { ...result.saved_portion_basis,
      estimate: withAfterPhoto(result.saved_portion_basis.estimate, path) };
  }
  return result;
}
export function photoMetadata(estimate = {}) {
  const paths = mealPhotoPaths(estimate);
  const metadata = paths.length ? { photo_path: paths[0], photo_paths: paths } : {};
  for (const key of ['after_photo_path', 'restaurant', 'restaurant_address', 'restaurant_order', 'substitutions', 'source_url', 'source_checked_on']) {
    if (estimate?.[key] !== undefined) metadata[key] = estimate[key];
  }
  return metadata;
}
function originalPhotoCountText(count) {
  return `${count} original meal photo${count === 1 ? '' : 's'} · up to ${maxMealPhotos}. Different angles show the same meal, not extra servings.`;
}
export function mealPhotoControls(estimate) {
  const count = mealPhotoPaths(estimate).length;
  return `<fieldset data-meal-photos><legend>Meal photos (optional)</legend>
    <p data-original-photo-count>${originalPhotoCountText(count)}</p>
    <div data-saved-photo-links></div>
    <label>Take a photo<input name="meal_photos" type="file" accept="image/*" capture="environment" /></label>
    <label>Choose photos from device<input name="meal_photos" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple /></label>
    <ul data-pending-photos></ul>
    <label><input type="checkbox" name="analyze_photos" /> Analyze meal photos when saving</label>
    <small>Leave unchecked to keep saved nutrition when only attaching photos. Your description and substitutions take priority. Use the separate leftover option for food remaining.</small>
    <p role="status" data-meal-photo-status></p></fieldset>`;
}
export function renderPendingPhotos(form) {
  const list = form.querySelector('[data-pending-photos]');
  if (!list) return;
  list.replaceChildren();
  for (const [index, file] of (form.mealPhotoFiles || []).entries()) {
    const li = document.createElement('li');
    li.append(document.createTextNode(file.name || `Photo ${index + 1}`));
    const remove = document.createElement('button');
    remove.type = 'button'; remove.dataset.removePendingPhoto = String(index);
    remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${file.name || 'photo'}`);
    li.append(remove); list.append(li);
  }
}
export function addMealPhotos(form, estimate, files) {
  const candidates = [...(form.mealPhotoFiles || []), ...files];
  const combined = candidates.filter((file, i) => candidates.findIndex(other => other.name === file.name && other.size === file.size && other.lastModified === file.lastModified) === i);
  if (mealPhotoPaths(estimate).length + combined.length > maxMealPhotos) throw new Error(`Use up to ${maxMealPhotos} meal photos in total.`);
  for (const file of combined) { const error = photoValidationMessage(file); if (error) throw new Error(error); }
  form.mealPhotoFiles = combined;
  renderPendingPhotos(form);
}
export async function showSavedPhotos(form, estimate, storage) {
  const holder = form.querySelector('[data-saved-photo-links]');
  if (!holder) return;
  const render = form.photoRender = Symbol();
  holder.replaceChildren();
  const originals = mealPhotoPaths(estimate);
  const count = form.querySelector('[data-original-photo-count]');
  if (count) count.textContent = originalPhotoCountText(originals.length);
  const after = estimate?.after_photo_path;
  const paths = after ? [...originals, after] : originals;
  const rows = await Promise.all(paths.map(async (path, index) => {
    const label = path === after ? 'After photo (leftovers)' : index === 0 ? 'Before photo (as served)' : `Meal photo ${index + 1}`;
    const row = document.createElement('p');
    const { data } = await storage.createSignedUrl(path, 300).catch(() => ({}));
    if (data?.signedUrl) {
      const link = document.createElement('a');
      link.href = data.signedUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = label;
      row.append(link);
    } else row.append(document.createTextNode(label + ' (preview unavailable)'));
    if (index > 0 && path !== after && form.querySelector('[data-adjust-leftovers]')) {
      const mark = document.createElement('button');
      mark.type = 'button'; mark.dataset.useSavedAfter = String(index);
      mark.className = 'button button-quiet';
      mark.textContent = `Use photo ${index + 1} as after photo`;
      row.append(' ', mark);
    }
    return row;
  }));
  if (form.isConnected && form.photoRender === render) holder.replaceChildren(...rows);
}
export async function uploadMealPhotos(files, existing, userId, storage) {
  if (existing.length + files.length > maxMealPhotos) throw new Error(`Use up to ${maxMealPhotos} meal photos in total.`);
  const uploaded = [];
  try {
    for (const file of files) {
      const problem = photoValidationMessage(file); if (problem) throw new Error(problem);
      const prepared = await preparePrivateImage(file);
      const path = `${userId}/meal-${crypto.randomUUID()}-${prepared.name.replace(/[^a-z0-9._-]/gi, '-')}`;
      const { error } = await storage.upload(path, prepared, { upsert: false, contentType: prepared.type });
      if (error) throw error;
      uploaded.push(path);
    }
    return uploaded;
  } catch (error) {
    if (uploaded.length) await storage.remove(uploaded).catch(() => {});
    throw error;
  }
}
