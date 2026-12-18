/**
 * Repair UTF-8 filenames that Multer/Busboy decoded as ISO-8859-1 (latin1).
 * Leaves already-valid Unicode strings (with codepoints > 0xFF) untouched.
 */
export function decodeMulterFilename(rawName = '') {
  const str = String(rawName || '');
  if (!str) return '';

  if (/^[\x00-\xff]+$/.test(str) && /[\x80-\xff]/.test(str)) {
    try {
      const decoded = Buffer.from(str, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD')) {
        return decoded;
      }
    } catch {}
  }
  return str;
}

export function sanitizeDownloadFilename(title, ext = '') {
  const cleanTitle = decodeMulterFilename(title)
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

  return `${cleanTitle || 'vietvoice'}${ext}`;
}

function toAsciiFallback(name) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/"/g, '');
}

/**
 * Build an RFC 5987 compliant Content-Disposition header with both ASCII fallback
 * and UTF-8 percent-encoded filename* so Chrome/Edge/Firefox on Windows preserve Vietnamese accents.
 */
export function buildAttachmentHeader(filename) {
  const utf8Name = decodeMulterFilename(filename).normalize('NFC');
  const asciiName = toAsciiFallback(utf8Name) || 'download';
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}
