const FXP_HEADER_SIZE = 60;
const SURGE_CHUNK_HEADER_SIZE = 32;
const MAX_PATCH_SIZE = 16 * 1024 * 1024;

function writeAscii(view, offset, text) {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

function readAscii(bytes, offset, length) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function encodeProgramName(name) {
  const encoder = new TextEncoder();
  const output = new Uint8Array(28);
  let offset = 0;
  for (const character of String(name || "Untitled").trim()) {
    const encoded = encoder.encode(character);
    if (offset + encoded.length > output.length) break;
    output.set(encoded, offset);
    offset += encoded.length;
  }
  return output;
}

/**
 * Serialize a Surge XT FPCh preset exactly like Surge's savePatchToPath:
 * 60-byte big-endian VST chunk header, then Surge's 32-byte little-endian
 * `sub3` patch_header, UTF-8 XML, and optional wavetable data (none here).
 */
export function packSurgeFxp(presetName, xmlContent) {
  if (typeof xmlContent !== "string" || !xmlContent.includes("<patch")) {
    throw new TypeError("A Surge <patch> XML document is required.");
  }
  const xmlBytes = new TextEncoder().encode(xmlContent);
  const chunkSize = SURGE_CHUNK_HEADER_SIZE + xmlBytes.length;
  const totalSize = FXP_HEADER_SIZE + chunkSize;
  if (totalSize > MAX_PATCH_SIZE) throw new RangeError("The Surge preset exceeds the 16 MB safety limit.");

  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  writeAscii(view, 0, "CcnK");
  view.setUint32(4, 0, false); // Surge factory exports deliberately use byteSize = 0.
  writeAscii(view, 8, "FPCh");
  view.setUint32(12, 1, false); // FXP format version
  writeAscii(view, 16, "cjs3");
  view.setUint32(20, 1, false); // Surge FX version
  view.setUint32(24, 1, false); // Surge writes numPrograms = 1 for FPCh.
  bytes.set(encodeProgramName(presetName), 28);
  view.setUint32(56, chunkSize, false);

  writeAscii(view, 60, "sub3");
  view.setUint32(64, xmlBytes.length, true);
  // Bytes 68–91 are six little-endian wavetable sizes, all left at zero.
  bytes.set(xmlBytes, 92);
  return bytes;
}

/** Parse and strictly validate the outer FXP and inner Surge chunk lengths. */
export function parseSurgeFxp(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 92 || bytes.byteLength > MAX_PATCH_SIZE) {
    throw new Error("Invalid Surge FXP size.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(bytes, 0, 4) !== "CcnK" || readAscii(bytes, 8, 4) !== "FPCh") {
    throw new Error("This is not a VST chunk preset (CcnK / FPCh).");
  }
  if (readAscii(bytes, 16, 4) !== "cjs3") {
    throw new Error("This FXP does not belong to Surge XT (expected plugin ID cjs3).");
  }
  if (view.getUint32(12, false) !== 1 || view.getUint32(20, false) !== 1) {
    throw new Error("Unsupported Surge FXP version.");
  }
  const chunkSize = view.getUint32(56, false);
  if (chunkSize < 32 || chunkSize !== bytes.byteLength - 60) {
    throw new Error("The FXP chunk length is inconsistent with the file size.");
  }
  if (readAscii(bytes, 60, 4) !== "sub3") {
    throw new Error("The Surge sub3 patch chunk is missing.");
  }
  const xmlSize = view.getUint32(64, true);
  const wavetableSizes = Array.from({ length: 6 }, (_, index) => view.getUint32(68 + index * 4, true));
  const expectedChunkSize = 32 + xmlSize + wavetableSizes.reduce((sum, size) => sum + size, 0);
  if (expectedChunkSize !== chunkSize || 92 + xmlSize > bytes.byteLength) {
    throw new Error("The Surge XML or wavetable lengths are inconsistent.");
  }
  const xmlBytes = bytes.subarray(92, 92 + xmlSize);
  let xml;
  try {
    xml = new TextDecoder("utf-8", { fatal: true }).decode(xmlBytes);
  } catch {
    throw new Error("The Surge patch XML is not valid UTF-8.");
  }
  if (!/^\s*<\?xml[^>]*\?>\s*<patch[\s>]/.test(xml) || !xml.includes("</patch>")) {
    throw new Error("The Surge chunk does not contain a complete patch XML document.");
  }

  const nameBytes = bytes.subarray(28, 56);
  const zero = nameBytes.indexOf(0);
  const name = new TextDecoder().decode(nameBytes.subarray(0, zero < 0 ? 28 : zero));
  return { name, xml, xmlBytes, chunkSize, wavetableSizes };
}

export function formatBytes(byteLength) {
  if (byteLength < 1024) return `${byteLength} B`;
  return `${(byteLength / 1024).toFixed(1)} KB`;
}

export const FXP_FORMAT = Object.freeze({
  headerSize: FXP_HEADER_SIZE,
  chunkHeaderSize: SURGE_CHUNK_HEADER_SIZE,
  xmlOffset: FXP_HEADER_SIZE + SURGE_CHUNK_HEADER_SIZE,
});
