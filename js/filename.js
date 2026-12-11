/**
 * モノクロまるっ - ファイル命名規則＆重複回避エンジン
 * 仕様 4.4 準拠:
 * - [接頭辞][元ファイル名（拡張子除く）][接尾辞][出力日時].[拡張子]（日時先頭/末尾・区切り文字 _ 設定可）
 * - 接頭辞・接尾辞・出力日時がすべて空の場合、自動でデフォルト接尾辞 `_bw` を付与
 * - OS禁止文字 (\ / : * ? " < > |) を検出＆自動サニタイズ
 * - 12桁日時フォーマット: XXXXYYZZTTTT
 * - バッチ内のファイル名重複時は末尾連番 (_01, _02, ...) を自動付与
 */
(function (global) {
  'use strict';

  const FORBIDDEN_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f]/g;
  const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const DEFAULT_FALLBACK_SUFFIX = '_bw';

  /**
   * 禁止文字が含まれているか判定する
   */
  function hasForbiddenChars(str) {
    if (!str) return false;
    FORBIDDEN_CHARS_RE.lastIndex = 0;
    return FORBIDDEN_CHARS_RE.test(str);
  }

  /**
   * OSのファイル名禁止文字を `_` に置換する
   */
  function sanitizeSegment(str) {
    if (!str) return '';
    return str.replace(FORBIDDEN_CHARS_RE, '_');
  }

  /**
   * ファイル名をベース名（拡張子除く）と拡張子（小文字、ドットなし）に分離する
   */
  function splitFilename(filename) {
    const clean = (filename || 'image').trim();
    const lastDot = clean.lastIndexOf('.');
    if (lastDot <= 0 || lastDot === clean.length - 1) {
      return { base: sanitizeSegment(clean) || 'image', ext: '' };
    }
    return {
      base: sanitizeSegment(clean.slice(0, lastDot)) || 'image',
      ext: clean.slice(lastDot + 1).toLowerCase(),
    };
  }

  /**
   * 12桁の出力日時文字列 (XXXXYYZZTTTT) を生成する
   * @param {Date} [date=new Date()]
   * @returns {string} 例: "202611221326"
   */
  function formatTimestamp12(date = new Date()) {
    const pad2 = (n) => String(n).padStart(2, '0');
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const hour = pad2(date.getHours());
    const minute = pad2(date.getMinutes());
    return `${year}${month}${day}${hour}${minute}`;
  }

  /**
   * 出力形式設定と元MIMEタイプから、実際の出力MIMEと拡張子を決定する
   * @param {'original'|'png'|'jpeg'} formatSetting
   * @param {string} originalMime
   * @returns {{ mimeType: 'image/png'|'image/jpeg', ext: 'png'|'jpg' }}
   */
  function resolveOutputFormat(formatSetting, originalMime) {
    if (formatSetting === 'png') {
      return { mimeType: 'image/png', ext: 'png' };
    }
    if (formatSetting === 'jpeg') {
      return { mimeType: 'image/jpeg', ext: 'jpg' };
    }
    // デフォルト（元画像と同じ形式。ただしWebPはPNG出力）
    if (originalMime === 'image/jpeg' || originalMime === 'image/jpg') {
      return { mimeType: 'image/jpeg', ext: 'jpg' };
    }
    return { mimeType: 'image/png', ext: 'png' };
  }

  /**
   * 2つの文字列を結合する際、区切り文字 `_` の有無を適用する
   * 既に接合部に `_` がある場合は二重 `__` を防止する
   */
  function joinPart(left, right, useSeparator) {
    if (!left) return right;
    if (!right) return left;
    if (!useSeparator) return left + right;
    if (left.endsWith('_') || right.startsWith('_')) {
      return left + right;
    }
    return `${left}_${right}`;
  }

  /**
   * 単一ファイルの出力名を生成する
   * @param {string} originalFilename
   * @param {string} originalMime
   * @param {Object} options
   * @param {string} options.prefix
   * @param {string} options.suffix
   * @param {boolean} options.includeTimestamp
   * @param {'end'|'start'} options.timestampPosition
   * @param {boolean} options.useSeparator
   * @param {'original'|'png'|'jpeg'} options.outputFormat
   * @param {Date} [options.date]
   * @returns {{ filename: string, basePart: string, ext: string, usedFallback: boolean, mimeType: string }}
   */
  function buildOutputFilename(originalFilename, originalMime, options) {
    const { base } = splitFilename(originalFilename);
    const { mimeType, ext } = resolveOutputFormat(options.outputFormat || 'original', originalMime);

    const prefixRaw = sanitizeSegment((options.prefix || '').trim());
    const suffixRaw = sanitizeSegment((options.suffix || '').trim());
    // ドットのみの接頭辞・接尾辞は隠しファイル化や末尾ドット除去後の区切り文字残留を防ぐため無効扱いとする
    const prefix = /^\.+$/.test(prefixRaw) ? '' : prefixRaw;
    const suffix = /^\.+$/.test(suffixRaw) ? '' : suffixRaw;
    const includeTimestamp = Boolean(options.includeTimestamp);
    const timestampPosition = options.timestampPosition === 'start' ? 'start' : 'end';
    const useSeparator = options.useSeparator !== false;
    const timestamp = includeTimestamp ? formatTimestamp12(options.date || new Date()) : '';

    // 必須ルール: 接頭辞・接尾辞・出力日時がすべて空なら自動接尾辞 _bw を付与して元画像との重複を防ぐ
    const allEmpty = !prefix && !suffix && !includeTimestamp;
    const effectiveSuffix = allEmpty ? DEFAULT_FALLBACK_SUFFIX : suffix;

    let assembled = '';
    if (timestamp && timestampPosition === 'start') {
      assembled = joinPart(assembled, timestamp, useSeparator);
    }
    if (prefix) {
      assembled = joinPart(assembled, prefix, useSeparator);
    }
    assembled = joinPart(assembled, base, useSeparator);
    if (effectiveSuffix) {
      if (allEmpty) {
        // 自動付与 _bw は常に元ファイル名と重複しないよう `_bw` として接続
        assembled = assembled.endsWith('_') ? `${assembled}bw` : `${assembled}${effectiveSuffix}`;
      } else {
        assembled = joinPart(assembled, effectiveSuffix, useSeparator);
      }
    }
    if (timestamp && timestampPosition === 'end') {
      assembled = joinPart(assembled, timestamp, useSeparator);
    }

    // 先頭ドット（隠しファイル化）および Windows 末尾ドット・スペース対策
    assembled = assembled.replace(/^\.+/, '').replace(/[. ]+$/, '');
    let usedFallback = allEmpty;
    const normalizedOrigBase = base.replace(/^\.+/, '').replace(/[. ]+$/, '');

    if (!assembled) {
      assembled = `image${DEFAULT_FALLBACK_SUFFIX}`;
      usedFallback = true;
    } else if (!allEmpty && assembled.toLowerCase() === normalizedOrigBase.toLowerCase()) {
      // サニタイズ後に元ベース名と同一になった場合も重複防止のため _bw を付与
      assembled = assembled.endsWith('_') ? `${assembled}bw` : `${assembled}${DEFAULT_FALLBACK_SUFFIX}`;
      usedFallback = true;
    }

    // Windows 予約デバイス名（CON, PRN, AUX, NUL, COM1〜9, LPT1〜9）回避
    if (WINDOWS_RESERVED_RE.test(assembled)) {
      assembled = `${assembled}${DEFAULT_FALLBACK_SUFFIX}`;
      usedFallback = true;
    }

    return {
      filename: `${assembled}.${ext}`,
      basePart: assembled,
      ext,
      usedFallback,
      mimeType,
    };
  }

  /**
   * 複数画像バッチの出力ファイル名リストを生成し、重複があれば末尾連番 (_01, _02, ...) を付与する
   * @param {Array<{ name: string, type: string }>} items
   * @param {Object} options
   * @returns {Array<{ filename: string, mimeType: string, ext: string, usedFallback: boolean }>}
   */
  function buildBatchFilenames(items, options) {
    const fixedDate = options.date || new Date();
    const optsWithDate = Object.assign({}, options, { date: fixedDate });
    const usedLower = new Set();

    return items.map((item) => {
      const result = buildOutputFilename(item.name, item.type, optsWithDate);
      let candidate = result.filename;
      let lower = candidate.toLowerCase();

      if (usedLower.has(lower)) {
        let counter = 1;
        while (usedLower.has(lower)) {
          const serial = String(counter).padStart(2, '0');
          candidate = `${joinPart(result.basePart, serial, true)}.${result.ext}`;
          lower = candidate.toLowerCase();
          counter++;
        }
      }

      usedLower.add(lower);
      return {
        filename: candidate,
        mimeType: result.mimeType,
        ext: result.ext,
        usedFallback: result.usedFallback,
      };
    });
  }

  global.MonokuroFilename = {
    FORBIDDEN_CHARS_RE,
    DEFAULT_FALLBACK_SUFFIX,
    hasForbiddenChars,
    sanitizeSegment,
    splitFilename,
    formatTimestamp12,
    resolveOutputFormat,
    buildOutputFilename,
    buildBatchFilenames,
  };
})(window);
