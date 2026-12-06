// Phones use their native rear-camera picker. Desktops can capture from a webcam.
export function initializePhotoCamera() {
  document.addEventListener("change", event => {
    const camera = event.target.closest("input[data-camera-for]");
    if (!camera?.files.length) return;
    const picker = document.getElementById(camera.dataset.cameraFor);
    const selected = new DataTransfer();
    for (const file of camera.files) selected.items.add(file);
    picker.files = selected.files;
    picker.dispatchEvent(new Event("change", {bubbles:true}));
    camera.value = "";
  });

  const mobileCamera = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (mobileCamera) return;
  document.addEventListener("click", async event => {
    const input = event.target.closest("input[type=file][capture]");
    if (!input) return;
    event.preventDefault();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "Take a photo");
    dialog.innerHTML = '<video autoplay muted playsinline width="320" aria-label="Camera preview"></video><p role="status">Opening camera…</p><button type="button" data-shutter disabled>Take photo</button> <button type="button" data-cancel>Close</button>';
    document.body.append(dialog);
    const video = dialog.querySelector("video"), shutter = dialog.querySelector("[data-shutter]"), status = dialog.querySelector('[role="status"]');
    let stream;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    const close = () => { if (dialog.open) dialog.close(); stop(); };
    window.addEventListener("pagehide", close, {once:true});
    dialog.addEventListener("close", () => { stop(); window.removeEventListener("pagehide", close); dialog.remove(); input.focus(); }, {once:true});
    dialog.querySelector("[data-cancel]").addEventListener("click", close);
    dialog.showModal();
    try {
      stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}}, audio:false});
      if (!dialog.open) { stop(); return; }
      video.srcObject = stream;
      await video.play();
      shutter.disabled = false;
      status.textContent = "Frame your photo, then select Take photo.";
    } catch {
      stop();
      video.hidden = true;
      status.textContent = "Camera unavailable. Check your camera permission, or close this window and choose a photo from your device.";
    }
    shutter.addEventListener("click", async () => {
      if (!video.videoWidth || !video.videoHeight) return;
      shutter.disabled = true;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!blob || !dialog.open) return;
        const files = new DataTransfer();
        files.items.add(new File([blob], "camera-" + Date.now() + ".jpg", {type:"image/jpeg"}));
        input.files = files.files;
        input.dispatchEvent(new Event("change", {bubbles:true}));
        close();
      } catch {
        status.textContent = "The photo could not be captured. Try again or choose a photo from your device.";
      } finally { shutter.disabled = false; }
    });
  });
}
