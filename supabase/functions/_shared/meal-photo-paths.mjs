/** Reject foreign paths and excessive image sets before reading private storage. */
export function validatedMealPhotoPaths(estimate, userId) {
  const paths = [...new Set([estimate?.photo_path, ...(Array.isArray(estimate?.photo_paths) ? estimate.photo_paths : [])].filter(Boolean))];
  const originals = paths.filter(path => path !== estimate?.after_photo_path);
  if (originals.length > 4) throw new Error('Use up to 4 meal photos in total.');
  const all = estimate?.after_photo_path ? [...paths, estimate.after_photo_path] : paths;
  if (all.some(path => typeof path !== 'string' || !path.startsWith(`${userId}/`) || path.includes('..') || path.includes('\\') || path.includes('%'))) {
    throw new Error('Invalid private meal photo path.');
  }
  return originals;
}
