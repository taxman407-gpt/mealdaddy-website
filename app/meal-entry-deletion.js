/** Keep the row available for retry until its private files have been removed. */
export async function deleteMealEntry(client, userId, entryId, photoPaths) {
  const ownEntry = () => client.from("ledger_entries");
  const { data: entry, error } = await ownEntry().select("nutrition_estimate")
    .eq("id", entryId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!entry) return;
  const estimate = entry.nutrition_estimate ?? {};
  const paths = new Set([...photoPaths(estimate), estimate.after_photo_path].filter(path =>
    typeof path === "string" && path.startsWith(userId + "/") && !path.includes("..")));
  if (paths.size) {
    const result = await client.storage.from("meal-photos").remove([...paths]);
    if (result.error) throw new Error("Photo removal could not finish. Open this entry and try Delete entry again.");
  }
  let deletion = ownEntry().delete().eq("id", entryId).eq("user_id", userId);
  // A second device may attach a photo while storage is being cleaned.
  for (const key of ["photo_path", "photo_paths", "after_photo_path"]) {
    const value = estimate[key];
    const field = "nutrition_estimate->>" + key;
    deletion = value == null ? deletion.is(field, null)
      : key === "photo_paths" ? deletion.eq("nutrition_estimate->photo_paths", JSON.stringify(value))
      : deletion.eq(field, value);
  }
  const result = await deletion.select("id").maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("The entry changed on another device. Reopen it and confirm deletion again.");
}
