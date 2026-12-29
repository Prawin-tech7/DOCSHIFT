const MAX_FILE_SIZE = 20 * 1024 * 1024;
const allowedTypes = {
  "pdf-to-word": { extension: ".pdf", endpoint: "/convert/pdf-to-word", output: "DOCX" },
  "word-to-pdf": { extension: ".docx", endpoint: "/convert/word-to-pdf", output: "PDF" },
};

const toast = document.querySelector(".toast");
let toastTimer;

function showToast(message, type = "error") {
  toast.textContent = message;
  toast.classList.toggle("success", type === "success");
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 5000);
}

function formatSize(bytes) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds) {
  const rounded = Math.max(0, Math.ceil(seconds));
  return rounded < 60 ? `~${rounded} sec` : `~${Math.floor(rounded / 60)} min ${rounded % 60} sec`;
}

function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "Measuring…";
  return bytesPerSecond >= 1024 * 1024
    ? `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
    : `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

function processingEstimate(file, converter) {
  const megabytes = file.size / (1024 * 1024);
  return 3 + megabytes * (converter.output === "PDF" ? 2 : 1.2);
}

document.querySelectorAll("[data-jump-to]").forEach((link) => {
  link.addEventListener("click", (event) => {
    const targetId = link.dataset.jumpTo;
    const target = document.getElementById(targetId);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    target.focus({ preventScroll: true });
    target.classList.remove("is-highlighted");
    void target.offsetWidth;
    target.classList.add("is-highlighted");
    document.querySelectorAll(".main-nav a").forEach((item) => item.classList.toggle("active", item.dataset.jumpTo === targetId));
    window.history.replaceState(null, "", `#${targetId}`);
    window.setTimeout(() => target.classList.remove("is-highlighted"), 1500);
  });
});

document.querySelectorAll(".converter-card").forEach((card) => {
  const converter = allowedTypes[card.dataset.converter];
  const input = card.querySelector(".file-input");
  const dropZone = card.querySelector(".drop-zone");
  const copy = card.querySelector(".drop-copy");
  const selectedFileDisplay = card.querySelector(".selected-file");
  const selectedFileName = card.querySelector(".selected-file-name");
  const selectedFileSize = card.querySelector(".selected-file-size");
  const convertButton = card.querySelector(".convert-button");
  const downloadButton = card.querySelector(".download-button");
  const resetButton = card.querySelector(".reset-button");
  const progressPanel = card.querySelector(".conversion-progress");
  const progressTrack = card.querySelector(".progress-track");
  const progressFill = card.querySelector(".progress-fill");
  const progressStage = card.querySelector(".progress-stage");
  const progressPercent = card.querySelector(".progress-percent");
  const metricPhase = card.querySelector(".metric-phase");
  const metricUploaded = card.querySelector(".metric-uploaded");
  const metricSpeed = card.querySelector(".metric-speed");
  const metricEta = card.querySelector(".metric-eta");
  const progressHint = card.querySelector(".progress-hint");
  let selectedFile = null;
  let busy = false;
  let estimateTimer = null;
  let downloadObjectUrl = null;

  function setUploadProgress(percent, uploaded, speed) {
    const safePercent = Math.max(0, Math.min(100, Math.round(percent)));
    progressPanel.hidden = false;
    progressPanel.classList.remove("is-processing", "is-complete", "is-error");
    progressStage.textContent = `Uploading file · ${safePercent}%`;
    progressPercent.textContent = `${safePercent}%`;
    progressTrack.setAttribute("aria-valuenow", String(safePercent));
    progressTrack.removeAttribute("aria-valuetext");
    progressFill.style.width = `${safePercent}%`;
    metricPhase.textContent = "Uploading";
    metricUploaded.textContent = `${formatSize(uploaded)} / ${formatSize(selectedFile.size)}`;
    metricSpeed.textContent = formatSpeed(speed);
    const secondsRemaining = speed > 0 ? (selectedFile.size - uploaded) / speed : 0;
    metricEta.textContent = speed > 0
      ? formatDuration(secondsRemaining + processingEstimate(selectedFile, converter))
      : "Estimating…";
    progressHint.textContent = "Upload percentage and speed are measured in your browser; the server conversion follows.";
  }

  function setProcessingProgress() {
    progressPanel.hidden = false;
    progressPanel.classList.remove("is-complete", "is-error");
    progressPanel.classList.add("is-processing");
    progressStage.textContent = "Upload complete · converting on server";
    progressPercent.textContent = "Uploaded";
    progressTrack.removeAttribute("aria-valuenow");
    progressTrack.setAttribute("aria-valuetext", "Upload complete. Document conversion is processing.");
    progressFill.style.width = "";
    metricPhase.textContent = "Converting";
    metricUploaded.textContent = "100%";
    metricEta.textContent = formatDuration(processingEstimate(selectedFile, converter));
    progressHint.textContent = "Processing time is an estimate. LibreOffice and PDF extraction do not expose an exact conversion percentage.";
  }

  function updateProcessingEstimate(remainingSeconds) {
    if (progressPanel.classList.contains("is-processing")) {
      metricEta.textContent = remainingSeconds > 0
        ? formatDuration(remainingSeconds)
        : "Taking longer than estimated";
    }
  }

  function clearSelection() {
    selectedFile = null;
    input.value = "";
    if (downloadObjectUrl) {
      URL.revokeObjectURL(downloadObjectUrl);
      downloadObjectUrl = null;
    }
    copy.querySelector("strong").textContent = converter.extension === ".pdf" ? "Drop a PDF here" : "Drop a Word file here";
    copy.querySelector("small").innerHTML = 'or <span>browse your files</span> · Up to 20 MB';
    selectedFileDisplay.hidden = true;
    selectedFileName.textContent = "";
    selectedFileSize.textContent = "";
    dropZone.classList.remove("has-file");
    convertButton.disabled = true;
    downloadButton.hidden = true;
    downloadButton.removeAttribute("href");
    downloadButton.removeAttribute("download");
    progressPanel.hidden = true;
    progressPanel.classList.remove("is-processing", "is-complete", "is-error");
    progressFill.style.width = "0";
    progressTrack.setAttribute("aria-valuenow", "0");
    progressTrack.removeAttribute("aria-valuetext");
    metricPhase.textContent = "Waiting";
    metricUploaded.textContent = "0%";
    metricSpeed.textContent = "—";
    metricEta.textContent = "—";
    window.clearInterval(estimateTimer);
    resetButton.hidden = true;
  }

  function chooseFile(file) {
    if (!file || busy) return;
    if (selectedFile) clearSelection();
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (extension !== converter.extension) {
      clearSelection();
      showToast(`Please choose a ${converter.extension.toUpperCase()} file.`);
      return;
    }
    if (file.size === 0) {
      clearSelection();
      showToast("That file is empty. Choose another file.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      clearSelection();
      showToast("This file is larger than 20 MB. Choose a smaller file.");
      return;
    }
    selectedFile = file;
    copy.querySelector("strong").textContent = "File selected";
    copy.querySelector("small").textContent = "Ready when you are";
    selectedFileName.textContent = file.name;
    selectedFileSize.textContent = formatSize(file.size);
    selectedFileDisplay.hidden = false;
    dropZone.classList.add("has-file");
    convertButton.disabled = false;
  }

  input.addEventListener("change", () => chooseFile(input.files[0]));
  dropZone.addEventListener("click", (event) => {
    if (event.target !== input) input.click();
  });
  dropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });
  ["dragenter", "dragover"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("drag-over");
    });
  });
  ["dragleave", "drop"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("drag-over");
    });
  });
  dropZone.addEventListener("drop", (event) => chooseFile(event.dataTransfer.files[0]));

  convertButton.addEventListener("click", () => {
    if (!selectedFile || busy) return;
    busy = true;
    const file = selectedFile;
    const startedAt = performance.now();
    const estimate = processingEstimate(file, converter);
    let lastSpeed = 0;
    let processingStartedAt = 0;
    convertButton.disabled = true;
    convertButton.classList.add("is-loading");
    convertButton.querySelector(".button-label").textContent = "Uploading…";

    const formData = new FormData();
    formData.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", converter.endpoint);
    xhr.responseType = "blob";
    xhr.timeout = 180000;

    xhr.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable) return;
      const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.001);
      lastSpeed = event.loaded / elapsedSeconds;
      const uploaded = Math.min(file.size, event.loaded);
      setUploadProgress(event.loaded / event.total * 100, uploaded, lastSpeed);
    });
    xhr.upload.addEventListener("load", () => {
      processingStartedAt = performance.now();
      setProcessingProgress();
      convertButton.querySelector(".button-label").textContent = "Converting…";
      window.clearInterval(estimateTimer);
      estimateTimer = window.setInterval(() => {
        const elapsed = (performance.now() - processingStartedAt) / 1000;
        updateProcessingEstimate(estimate - elapsed);
      }, 1000);
    });
    function finishRequest() {
      window.clearInterval(estimateTimer);
      busy = false;
      convertButton.classList.remove("is-loading");
      if (downloadButton.hidden) {
        convertButton.disabled = !selectedFile;
        convertButton.querySelector(".button-label").textContent = `Convert to ${converter.output === "DOCX" ? "Word" : "PDF"}`;
      }
    }

    xhr.addEventListener("load", async () => {
      window.clearInterval(estimateTimer);
      if (xhr.status < 200 || xhr.status >= 300) {
        let errorMessage = "Conversion failed. Please try again.";
        try {
          const errorResult = JSON.parse(await xhr.response.text());
          errorMessage = errorResult.error || errorMessage;
        } catch {
          // Keep the readable fallback when the server does not return JSON.
        }
        showToast(errorMessage);
        progressPanel.classList.add("is-error");
        progressStage.textContent = "Conversion stopped";
        metricPhase.textContent = "Failed";
        finishRequest();
        return;
      }

      let result;
      try {
        const contentDisposition = xhr.getResponseHeader("Content-Disposition") || "";
        const filenameMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
        result = {
          blob: xhr.response,
          filename: filenameMatch ? filenameMatch[1] : `converted${converter.extension === ".pdf" ? ".docx" : ".pdf"}`,
        };
      } catch {
        showToast("The converted file could not be prepared for download. Please try again.");
        progressPanel.classList.add("is-error");
        progressStage.textContent = "Could not prepare the download";
        metricPhase.textContent = "Failed";
        finishRequest();
        return;
      }

      progressPanel.classList.remove("is-processing");
      progressPanel.classList.add("is-complete");
      progressStage.textContent = "Conversion complete · ready to download";
      progressPercent.textContent = "100%";
      progressTrack.setAttribute("aria-valuenow", "100");
      progressTrack.setAttribute("aria-valuetext", "Conversion complete.");
      metricPhase.textContent = "Complete";
      metricEta.textContent = `${((performance.now() - startedAt) / 1000).toFixed(1)} sec total`;
      metricSpeed.textContent = formatSpeed(lastSpeed);
      progressHint.textContent = "Your converted file is ready. Select Download to save it.";
      downloadObjectUrl = URL.createObjectURL(result.blob);
      downloadButton.href = downloadObjectUrl;
      downloadButton.download = result.filename;
      downloadButton.hidden = false;
      showToast(`${converter.output} is ready to download.`, "success");
      resetButton.hidden = false;
      convertButton.querySelector(".button-label").textContent = "Converted successfully";
      finishRequest();
    });
    xhr.addEventListener("error", () => {
      showToast("Could not reach the server. Check your connection and try again.");
      progressPanel.classList.add("is-error");
      progressStage.textContent = "Network connection interrupted";
      metricPhase.textContent = "Failed";
      finishRequest();
    });
    xhr.addEventListener("timeout", () => {
      showToast("Conversion took too long. Please try again with a smaller file.");
      progressPanel.classList.add("is-error");
      progressStage.textContent = "Request timed out";
      metricPhase.textContent = "Timed out";
      finishRequest();
    });
    xhr.send(formData);
  });

  resetButton.addEventListener("click", () => {
    clearSelection();
    convertButton.querySelector(".button-label").textContent = `Convert to ${converter.output === "DOCX" ? "Word" : "PDF"}`;
  });
});

const feedbackForm = document.querySelector(".feedback-form");
const feedbackStatus = document.querySelector(".feedback-status");
const feedbackButton = feedbackForm.querySelector(".feedback-button");

feedbackForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  feedbackButton.disabled = true;
  feedbackStatus.classList.remove("is-error", "is-success");
  feedbackStatus.textContent = "Saving feedback…";
  try {
    const response = await fetch("/feedback", { method: "POST", body: new FormData(feedbackForm) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Feedback could not be saved.");
    feedbackStatus.textContent = "Thanks — your feedback was saved.";
    feedbackStatus.classList.add("is-success");
    feedbackForm.reset();
    showToast("Thanks for helping improve DocShift.", "success");
  } catch (error) {
    feedbackStatus.textContent = error instanceof TypeError ? "Could not reach the server. Please try again." : error.message;
    feedbackStatus.classList.add("is-error");
  } finally {
    feedbackButton.disabled = false;
  }
});
