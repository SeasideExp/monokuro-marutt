/**
 * モノクロまるっ - クライアントサイド完結・ゼロ依存 ZIP 生成モジュール
 * PNG / JPEG は既に圧縮済みのため、無圧縮 STORE 方式（Method 0）＋ CRC-32 ＋ UTF-8 フラグ (0x0800) で
 * 高速かつ日本語ファイル名文字化けなしに標準準拠の ZIP アーカイブをブラウザ内で生成する。
 */
(function (global) {
  'use strict';

  const textEncoder = new TextEncoder();

  // CRC-32 ルックアップテーブルを事前計算
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function toDosDateTime(date) {
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const seconds = Math.floor(date.getSeconds() / 2);

    const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
    return { dosTime, dosDate };
  }

  /**
   * エントリ配列から ZIP Blob を生成する
   * @param {Array<{ name: string, data: Uint8Array, date?: Date }>} entries
   * @returns {Blob}
   */
  function createZipBlob(entries) {
    if (entries.length > 0xffff) {
      throw new Error('ZIPに格納できるファイル数の上限（65,535件）を超えています。');
    }
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = textEncoder.encode(entry.name);
      const dataBytes = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
      const fileCrc = crc32(dataBytes);
      const size = dataBytes.length;
      if (offset + 30 + nameBytes.length + size > 0xffffffff) {
        throw new Error('ZIPファイルの合計サイズが上限（4GB）を超えています。枚数を分けて書き出してください。');
      }
      const { dosTime, dosDate } = toDosDateTime(entry.date || new Date());

      // Local File Header (30 bytes + filename)
      const localHeader = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(localHeader);
      lv.setUint32(0, 0x04034b50, true); // signature
      lv.setUint16(4, 20, true);         // version needed (2.0)
      lv.setUint16(6, 0x0800, true);     // general purpose bit flag: UTF-8 filename
      lv.setUint16(8, 0, true);          // compression method: 0 (STORE)
      lv.setUint16(10, dosTime, true);   // mod time
      lv.setUint16(12, dosDate, true);   // mod date
      lv.setUint32(14, fileCrc, true);   // CRC-32
      lv.setUint32(18, size, true);      // compressed size
      lv.setUint32(22, size, true);      // uncompressed size
      lv.setUint16(26, nameBytes.length, true); // file name length
      lv.setUint16(28, 0, true);         // extra field length
      new Uint8Array(localHeader, 30).set(nameBytes);

      localParts.push(new Uint8Array(localHeader), dataBytes);

      // Central Directory Header (46 bytes + filename)
      const centralHeader = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(centralHeader);
      cv.setUint32(0, 0x02014b50, true); // signature
      cv.setUint16(4, 20, true);         // version made by
      cv.setUint16(6, 20, true);         // version needed
      cv.setUint16(8, 0x0800, true);     // flags: UTF-8
      cv.setUint16(10, 0, true);         // compression: STORE
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, fileCrc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);         // extra length
      cv.setUint16(32, 0, true);         // comment length
      cv.setUint16(34, 0, true);         // disk number start
      cv.setUint16(36, 0, true);         // internal attributes
      cv.setUint32(38, 0, true);         // external attributes
      cv.setUint32(42, offset, true);    // relative offset of local header
      new Uint8Array(centralHeader, 46).set(nameBytes);

      centralParts.push(new Uint8Array(centralHeader));
      offset += localHeader.byteLength + size;
    }

    let centralSize = 0;
    for (const part of centralParts) {
      centralSize += part.length;
    }

    // End of Central Directory Record (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);           // signature
    ev.setUint16(4, 0, true);                    // disk number
    ev.setUint16(6, 0, true);                    // central dir start disk
    ev.setUint16(8, entries.length, true);       // entries on this disk
    ev.setUint16(10, entries.length, true);      // total entries
    ev.setUint32(12, centralSize, true);         // central dir size
    ev.setUint32(16, offset, true);              // central dir offset
    ev.setUint16(20, 0, true);                   // comment length

    return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], {
      type: 'application/zip',
    });
  }

  global.MonokuroZip = {
    crc32,
    createZipBlob,
  };
})(window);
