/* ============================================================
   Dowtube Client-Side Conversion Engines (Zero External CDN)
   1. Image(s) -> Valid PDF 1.4 binary
   2. PDF Text Extraction (uncompressed + FlateDecode streams)
   3. Text -> Valid Word .docx (OOXML ZIP) & .doc
   4. Audio / Video -> Lossless 16-bit PCM WAV (with trim & gain)
   ============================================================ */

window.DowtubeConverters = (() => {
  'use strict';

  const encoder = new TextEncoder();

  function concatUint8Arrays(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  function strBytes(str) {
    return encoder.encode(str);
  }

  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(',')[1];
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Could not load image: ${file.name}`));
      };
      img.src = url;
    });
  }

  function imageToJpegBytes(img, maxDim = 2200, quality = 0.88) {
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return {
      bytes: dataUrlToUint8Array(dataUrl),
      width: w,
      height: h
    };
  }

  /* ------------------------------------------------------------
     1. Image(s) -> PDF 1.4
     ------------------------------------------------------------ */
  async function imagesToPdf(files, options = {}) {
    if (!files || !files.length) throw new Error('No images provided.');

    const pageSize = options.pageSize || 'a4';
    const orientation = options.orientation || 'portrait';
    const margin = Number.isFinite(Number(options.margin)) ? Number(options.margin) : 24;
    const jpegQuality = Math.min(0.96, Math.max(0.4, Number(options.quality) || 0.88));
    const maxDim = Number(options.maxDim) || 2200;

    // PDF points (72 pt = 1 inch)
    const sizes = {
      a4: [595.28, 841.89],
      letter: [612, 792]
    };

    const objects = [];
    const addObject = (chunks) => {
      objects.push(Array.isArray(chunks) ? concatUint8Arrays(chunks) : strBytes(chunks));
      return objects.length; // 1-based object number
    };

    const catalogId = addObject(''); // placeholder 1
    const pagesId = addObject('');   // placeholder 2
    const pageIds = [];

    for (let i = 0; i < files.length; i++) {
      const img = await loadImageFromFile(files[i]);
      const jpeg = imageToJpegBytes(img, maxDim, jpegQuality);

      let pageW, pageH;
      if (pageSize === 'fit') {
        pageW = jpeg.width + margin * 2;
        pageH = jpeg.height + margin * 2;
      } else {
        const base = sizes[pageSize] || sizes.a4;
        if (orientation === 'landscape') {
          pageW = Math.max(base[0], base[1]);
          pageH = Math.min(base[0], base[1]);
        } else {
          pageW = Math.min(base[0], base[1]);
          pageH = Math.max(base[0], base[1]);
        }
      }

      const availW = Math.max(10, pageW - margin * 2);
      const availH = Math.max(10, pageH - margin * 2);
      const ratio = Math.min(availW / jpeg.width, availH / jpeg.height);
      const drawW = +(jpeg.width * ratio).toFixed(2);
      const drawH = +(jpeg.height * ratio).toFixed(2);
      const drawX = +((pageW - drawW) / 2).toFixed(2);
      const drawY = +((pageH - drawH) / 2).toFixed(2);

      const imgObjId = addObject([
        strBytes(
          `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height}` +
          ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>\nstream\n`
        ),
        jpeg.bytes,
        strBytes('\nendstream')
      ]);

    const content = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;
      const contentBytes = strBytes(content);
      const contentObjId = addObject([
        strBytes(`<< /Length ${contentBytes.length} >>\nstream\n`),
        contentBytes,
        strBytes('endstream')
      ]);

      const pageObjId = addObject(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}]` +
        ` /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`
      );
      pageIds.push(pageObjId);
    }

    objects[catalogId - 1] = strBytes(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    objects[pagesId - 1] = strBytes(
      `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
    );

    const chunks = [];
    const offsets = [0];
    const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
    chunks.push(header);
    let pos = header.length;

    for (let i = 0; i < objects.length; i++) {
      offsets.push(pos);
      const prefix = strBytes(`${i + 1} 0 obj\n`);
      const suffix = strBytes('\nendobj\n');
      chunks.push(prefix, objects[i], suffix);
      pos += prefix.length + objects[i].length + suffix.length;
    }

    const xrefStart = pos;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    chunks.push(strBytes(xref));

    return new Blob([concatUint8Arrays(chunks)], { type: 'application/pdf' });
  }

  /* ------------------------------------------------------------
     2. PDF Text Extractor (Pure JS + DecompressionStream)
     ------------------------------------------------------------ */
  function bytesToLatin1(bytes) {
    let out = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return out;
  }

  async function inflateBytes(data) {
    if (typeof DecompressionStream === 'undefined') return null;
    for (const algo of ['deflate', 'deflate-raw']) {
      try {
        const ds = new DecompressionStream(algo);
        const writer = ds.writable.getWriter();
        writer.write(data);
        writer.close();
        const res = new Response(ds.readable);
        const buf = await res.arrayBuffer();
        return new Uint8Array(buf);
      } catch (_) {
        // try next algorithm
      }
    }
    return null;
  }

  function decodePdfLiteralString(str) {
    let out = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length) {
        const next = str[++i];
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === 'b') out += '\b';
        else if (next === 'f') out += '\f';
        else if (next === '(' || next === ')' || next === '\\') out += next;
        else if (next >= '0' && next <= '7') {
          let oct = next;
          if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
          if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
          out += String.fromCharCode(parseInt(oct, 8));
        } else if (next === '\r' && str[i + 1] === '\n') {
          i++;
        } else if (next === '\n' || next === '\r') {
          // line continuation
        } else {
          out += next;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  function decodePdfHexString(hex) {
    const clean = hex.replace(/\s+/g, '');
    const padded = clean.length % 2 === 1 ? clean + '0' : clean;
    const bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < padded.length; i += 2) {
      bytes[i / 2] = parseInt(padded.slice(i, i + 2), 16) || 0;
    }
    // Check UTF-16BE BOM or null-padded UTF-16BE without BOM
    const hasBom = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff;
    let looksUtf16 = false;
    if (!hasBom && bytes.length >= 4 && bytes.length % 2 === 0) {
      let zeroEven = 0;
      for (let i = 0; i < bytes.length; i += 2) {
        if (bytes[i] === 0) zeroEven++;
      }
      looksUtf16 = zeroEven >= bytes.length / 4;
    }
    if (hasBom || looksUtf16) {
      const start = hasBom ? 2 : 0;
      let out = '';
      for (let i = start; i + 1 < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        if (code !== 0) out += String.fromCharCode(code);
      }
      return out;
    }
    return bytesToLatin1(bytes);
  }

  function parseTextFromContentStream(content) {
    const lines = [];
    const btRegex = /BT\b([\s\S]*?)\bET\b/g;
    let btMatch;

    while ((btMatch = btRegex.exec(content)) !== null) {
      const block = btMatch[1];
      let current = '';

      const flush = () => {
        const cleaned = current.replace(/[ \t]+/g, ' ').trim();
        if (cleaned) lines.push(cleaned);
        current = '';
      };

      // Parse literal strings (...), hex strings <...>, TJ arrays [...], and line moves (including Tm)
      const tokenRegex = /\[((?:\\.|[^\]])*?)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")|\b(T\*|TD|Td|Tm)\b/g;
      let m;
      while ((m = tokenRegex.exec(block)) !== null) {
        if (m[1] !== undefined) {
          const arrInner = m[1];
          const itemRegex = /\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
          let im;
          while ((im = itemRegex.exec(arrInner)) !== null) {
            if (im[1] !== undefined) current += decodePdfLiteralString(im[1]);
            else if (im[2] !== undefined) current += decodePdfHexString(im[2]);
            else if (im[3] !== undefined && Number(im[3]) < -180) current += ' ';
          }
        } else if (m[2] !== undefined) {
          current += decodePdfLiteralString(m[2]);
        } else if (m[3] !== undefined) {
          current += decodePdfHexString(m[3]);
        } else if (m[4] !== undefined) {
          if (current.trim()) flush();
        }
      }
      flush();
    }

    return lines.join('\n');
  }

  async function extractPdfText(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const raw = bytesToLatin1(bytes);

    // Estimate page count
    const pageMatches = raw.match(/\/Type\s*\/Page(?!s)\b/g);
    const pageCount = pageMatches ? pageMatches.length : 1;

    const extractedChunks = [];
    let searchIdx = 0;

    while (searchIdx < raw.length) {
      const streamStart = raw.indexOf('stream', searchIdx);
      if (streamStart === -1) break;

      // Ensure keyword boundary (avoid 'endstream')
      const prevChar = streamStart > 0 ? raw[streamStart - 1] : '';
      if (prevChar === 'd') {
        searchIdx = streamStart + 6;
        continue;
      }

      let dataStart = streamStart + 6;
      if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
      else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1;
      else {
        searchIdx = streamStart + 6;
        continue;
      }

      const streamEnd = raw.indexOf('endstream', dataStart);
      if (streamEnd === -1) break;

      let dataEnd = streamEnd;
      if (raw[dataEnd - 2] === '\r' && raw[dataEnd - 1] === '\n') dataEnd -= 2;
      else if (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r') dataEnd -= 1;

      const dictWindow = raw.slice(Math.max(0, streamStart - 400), streamStart);
      const isFlate = /\/FlateDecode\b/.test(dictWindow);
      const isImage = /\/Subtype\s*\/Image\b/.test(dictWindow);

      if (!isImage && dataEnd > dataStart) {
        const slice = bytes.subarray(dataStart, dataEnd);
        let decodedText = '';
        if (isFlate) {
          const inflated = await inflateBytes(slice);
          if (inflated) decodedText = bytesToLatin1(inflated);
        } else {
          decodedText = bytesToLatin1(slice);
        }

        if (decodedText && decodedText.includes('BT') && decodedText.includes('ET')) {
          const txt = parseTextFromContentStream(decodedText);
          if (txt.trim()) extractedChunks.push(txt.trim());
        }
      }

      searchIdx = streamEnd + 9;
    }

    const combined = extractedChunks
      .join('\n\n')
      .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F\u2000-\u206F]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      text: combined,
      pageCount,
      isScannedLikely: combined.length < 10
    };
  }

  /* ------------------------------------------------------------
     3. Pure-JS ZIP Builder + Valid OOXML .docx Generator
     ------------------------------------------------------------ */
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function writeU16(view, off, val) { view.setUint16(off, val, true); }
  function writeU32(view, off, val) { view.setUint32(off, val >>> 0, true); }

  function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = strBytes(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : strBytes(entry.data);
      const crc = crc32(data);

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      writeU32(lv, 0, 0x04034b50);
      writeU16(lv, 4, 20);
      writeU16(lv, 6, 0);
      writeU16(lv, 8, 0); // store (uncompressed) for universal compatibility
      writeU16(lv, 10, 0);
      writeU16(lv, 12, 0x5421);
      writeU32(lv, 14, crc);
      writeU32(lv, 18, data.length);
      writeU32(lv, 22, data.length);
      writeU16(lv, 26, nameBytes.length);
      writeU16(lv, 28, 0);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, data);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      writeU32(cv, 0, 0x02014b50);
      writeU16(cv, 4, 20);
      writeU16(cv, 6, 20);
      writeU16(cv, 8, 0);
      writeU16(cv, 10, 0);
      writeU16(cv, 12, 0);
      writeU16(cv, 14, 0x5421);
      writeU32(cv, 16, crc);
      writeU32(cv, 20, data.length);
      writeU32(cv, 24, data.length);
      writeU16(cv, 28, nameBytes.length);
      writeU16(cv, 30, 0);
      writeU16(cv, 32, 0);
      writeU16(cv, 34, 0);
      writeU16(cv, 36, 0);
      writeU32(cv, 38, 0);
      writeU32(cv, 42, offset);
      central.set(nameBytes, 46);

      centralParts.push(central);
      offset += localHeader.length + data.length;
    }

    const centralBytes = concatUint8Arrays(centralParts);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    writeU32(ev, 0, 0x06054b50);
    writeU16(ev, 4, 0);
    writeU16(ev, 6, 0);
    writeU16(ev, 8, entries.length);
    writeU16(ev, 10, entries.length);
    writeU32(ev, 12, centralBytes.length);
    writeU32(ev, 16, offset);
    writeU16(ev, 20, 0);

    return concatUint8Arrays([...localParts, centralBytes, eocd]);
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function createDocxBlob(text, title = 'Dowtube Document') {
    const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
    const bodyXml = paragraphs.map(line => {
      if (!line.trim()) return '<w:p/>';
      return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`;
    }).join('');

    const contentTypes =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>';

    const rootRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';

    const docRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    const styles =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>' +
      '<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
      '</w:styles>';

    const documentXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body>' +
      `<w:p><w:r><w:rPr><w:b/><w:sz w:val="30"/></w:rPr><w:t>${escapeXml(title)}</w:t></w:r></w:p>` +
      bodyXml +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
      '</w:body></w:document>';

    const zipBytes = buildZip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'word/_rels/document.xml.rels', data: docRels },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/document.xml', data: documentXml }
    ]);

    return new Blob([zipBytes], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }

  function createDocBlob(text, title = 'Dowtube Document') {
    const htmlParas = text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(line => (line.trim() ? `<p>${escapeXml(line)}</p>` : '<p>&nbsp;</p>'))
      .join('\n');

    const html =
      `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">` +
      `<head><meta charset="utf-8"><title>${escapeXml(title)}</title>` +
      `<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111;}</style></head>` +
      `<body><h2>${escapeXml(title)}</h2>${htmlParas}</body></html>`;

    return new Blob(['\ufeff', html], { type: 'application/msword' });
  }

  /* ------------------------------------------------------------
     4. Audio / Video -> 16-bit PCM WAV Converter (Web Audio API)
     ------------------------------------------------------------ */
  function encodeWav(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const numFrames = audioBuffer.length;
    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const dataSize = numFrames * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) channels.push(audioBuffer.getChannelData(ch));

    let offset = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        let sample = channels[ch][i];
        sample = Math.max(-1, Math.min(1, sample));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }

    return new Blob([buffer], { type: 'audio/wav' });
  }

  async function convertAudioToWav(file, options = {}) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio API is not supported in this browser.');

    const rawBuffer = await file.arrayBuffer();
    const decodeCtx = new AudioCtx();
    let decoded;
    try {
      decoded = await decodeCtx.decodeAudioData(rawBuffer.slice(0));
    } finally {
      if (decodeCtx.close) decodeCtx.close().catch(() => {});
    }

    const sampleRate = Number(options.sampleRate) || 44100;
    const channels = Math.min(2, Math.max(1, Number(options.channels) || 2));
    const gainValue = Number.isFinite(Number(options.gain)) ? Number(options.gain) : 1;

    const startSec = Math.max(0, Number(options.trimStart) || 0);
    if (startSec >= decoded.duration) {
      throw new Error(`Trim start (${startSec.toFixed(1)}s) must be less than audio duration (${decoded.duration.toFixed(1)}s).`);
    }
    const rawEnd = Number(options.trimEnd);
    const endSec = rawEnd > 0 ? Math.min(decoded.duration, rawEnd) : decoded.duration;
    if (endSec <= startSec) {
      throw new Error('Trim end must be greater than trim start.');
    }
    const outDuration = Math.max(0.05, endSec - startSec);
    const outFrames = Math.ceil(outDuration * sampleRate);

    const offlineCtx = new OfflineAudioContext(channels, outFrames, sampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;

    const gainNode = offlineCtx.createGain();
    gainNode.gain.value = gainValue;

    source.connect(gainNode);
    gainNode.connect(offlineCtx.destination);
    source.start(0, startSec, outDuration);

    const rendered = await offlineCtx.startRendering();
    const blob = encodeWav(rendered);

    return {
      blob,
      duration: outDuration,
      sampleRate,
      channels
    };
  }

  return {
    imagesToPdf,
    extractPdfText,
    createDocxBlob,
    createDocBlob,
    convertAudioToWav
  };
})();
