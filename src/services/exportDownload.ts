import { loadPlatformFile, tauriInternals } from "./platformFileEnvironment";

export function exportFileName(pdfName: string, suffix: string, extension: string): string {
  const baseName = pdfName.replace(/\.pdf$/i, "").replace(/[\\/]/g, "_") || "plan";
  return `${baseName}-${suffix}.${extension}`;
}

/**
 * Browsers download through a temporary link, synchronously, and return nothing. The desktop
 * webview cancels such downloads, so it asks for a path instead and resolves to false when the
 * user cancels.
 */
export function downloadBlob(
  blob: Blob,
  fileName: string,
  urlLifetimeMs: number,
): void | Promise<boolean> {
  if (tauriInternals()) {
    return loadPlatformFile().then(({ saveExportFile }) => saveExportFile(blob, fileName));
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), urlLifetimeMs);
  }
}

export function downloadExportFile(
  contents: BlobPart,
  fileName: string,
  mimeType: string,
): void | Promise<boolean> {
  return downloadBlob(new Blob([contents], { type: mimeType }), fileName, 250);
}
