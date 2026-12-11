/**
 * モノクロまるっ - コア画像処理エンジン
 * Rec.709 グレースケール化 / 拡張スクリーン補正 / シャドウ持ち上げ / 白の丸め込み
 * 256段階 LUT による高速リアルタイム処理 & 自動補正アルゴリズム
 */
(function (global) {
  'use strict';

  const LUMA_R = 0.2126;
  const LUMA_G = 0.7152;
  const LUMA_B = 0.0722;

  const AUTO_EXCLUDE_THRESHOLD = 250; // 輝度250以上は解析対象から除外
  const AUTO_P_MIN = 1.0;
  const AUTO_P_MAX = 3.0;

  /**
   * 数値を指定範囲にクランプする
   */
  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  /**
   * RGB から Rec.709 輝度 (0〜255) を算出する
   */
  function rgbToLuminance(r, g, b) {
    return Math.round(LUMA_R * r + LUMA_G * g + LUMA_B * b);
  }

  /**
   * 256段階 LUT（ルックアップテーブル）を構築する
   * @param {Object} params
   * @param {number} params.screenStrength スクリーン強度 (0〜300, %) -> p = 1.0 + strength/100
   * @param {number} params.whiteThreshold 白の丸め込み閾値 (235〜255)
   * @param {number} [params.shadowLift=0] シャドウ持ち上げ (0〜200, %)
   * @returns {Uint8Array} 長さ256の変換テーブル
   */
  function buildLUT({ screenStrength = 0, whiteThreshold = 250, shadowLift = 0 }) {
    const lut = new Uint8Array(256);
    const p = 1.0 + clamp(screenStrength, 0, 300) / 100.0;
    const thresholdByte = clamp(Math.round(whiteThreshold), 1, 255);
    const T = thresholdByte / 255.0;
    const s = clamp(shadowLift, 0, 200) / 100.0;

    for (let i = 0; i < 256; i++) {
      const x = i / 255.0;

      // 1. 拡張スクリーン補正: x' = 1 - (1 - x)^p
      let x1 = p === 1.0 ? x : 1.0 - Math.pow(1.0 - x, p);

      // 2. シャドウ持ち上げ（補助機能: 暗部中心に単調増加で滑らかに持ち上げ、純黒0とハイライトを保護）
      if (s > 0 && x1 > 0 && x1 < 1) {
        const lift = s * 0.30 * Math.pow(1.0 - x1, 2.5) * Math.pow(x1, 0.35);
        x1 = Math.min(1.0, x1 + lift);
      }

      // 3. 白の丸め込み（線形スケーリングによるレベル補正）: x'' = min(1.0, x' / T)
      const x2 = T >= 1.0 ? x1 : Math.min(1.0, x1 / T);

      lut[i] = clamp(Math.round(x2 * 255), 0, 255);
    }

    return lut;
  }

  /**
   * RGBA ImageData からグレースケールバッファ（透明ピクセルは白紙合成）・不透明マスク・256階調ヒストグラムを生成する
   * @param {Uint8ClampedArray} rgba
   * @param {number} pixelCount
   * @returns {{ grayBuffer: Uint8Array, opaqueMask: Uint8Array, compositedRGBA: Uint8ClampedArray, histogram: Uint32Array }}
   */
  function analyzeImagePixels(rgba, pixelCount) {
    const grayBuffer = new Uint8Array(pixelCount);
    const opaqueMask = new Uint8Array(pixelCount);
    const compositedRGBA = new Uint8ClampedArray(pixelCount * 4);
    const histogram = new Uint32Array(256);

    for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
      const a = rgba[j + 3];
      let r = rgba[j];
      let g = rgba[j + 1];
      let b = rgba[j + 2];

      // 完全透過 (alpha === 0) は黒つぶれ判定から除外するためフラグを記録
      opaqueMask[i] = a > 0 ? 1 : 0;

      // 透過領域がある場合は白紙（RGB 255,255,255）上にアルファ合成
      if (a < 255) {
        const alpha = a / 255.0;
        const inv = 1.0 - alpha;
        r = Math.round(r * alpha + 255 * inv);
        g = Math.round(g * alpha + 255 * inv);
        b = Math.round(b * alpha + 255 * inv);
      }

      compositedRGBA[j] = r;
      compositedRGBA[j + 1] = g;
      compositedRGBA[j + 2] = b;
      compositedRGBA[j + 3] = 255;

      const y = Math.round(LUMA_R * r + LUMA_G * g + LUMA_B * b);
      grayBuffer[i] = y;
      histogram[y]++;
    }

    return { grayBuffer, opaqueMask, compositedRGBA, histogram };
  }

  /**
   * 輝度ヒストグラム（完全透過除外済み）から3指標で黒つぶれの可能性を診断する
   * - 指標A: 実質的な黒つぶれ割合 (輝度 0〜15 の割合)
   * - 指標B: 左端のスパイク率 (輝度 0〜2 ÷ 輝度 3〜15)
   * - 指標C: ヒストグラムの偏り (中央値・平均輝度による全体露出不足)
   * @param {Uint32Array} histogram
   */
  function analyzeBlackCrush(histogram) {
    let total = 0;
    let lumaSum = 0;
    let clip0to2 = 0;
    let nearDark3to15 = 0;

    for (let i = 0; i < 256; i++) {
      const c = histogram[i];
      total += c;
      lumaSum += i * c;
      if (i <= 2) clip0to2 += c;
      else if (i <= 15) nearDark3to15 += c;
    }

    if (total === 0) {
      return {
        level: 'none',
        badge: '判定不可',
        title: '判定できる画素がありません',
        detail: '不透明な領域が見つかりませんでした。',
        darkRatio: 0,
        clipRatio: 0,
        spikeRatio: 0,
        medianLuma: 0,
        meanLuma: 0,
        score: 0,
      };
    }

    // 中央値（50パーセンタイル）を算出
    const half = total * 0.5;
    let acc = 0;
    let medianLuma = 0;
    for (let i = 0; i < 256; i++) {
      acc += histogram[i];
      if (acc >= half) {
        medianLuma = i;
        break;
      }
    }

    const meanLuma = lumaSum / total;
    const dark0to15 = clip0to2 + nearDark3to15;
    const darkRatio = dark0to15 / total;
    const clipRatio = clip0to2 / total;
    const spikeRatio =
      nearDark3to15 > 0 ? clip0to2 / nearDark3to15 : clip0to2 > 0 ? 99.0 : 0.0;

    // 3指標の組み合わせスコア化
    let score = 0;
    // 指標A: 暗部面積 (0〜15)
    if (darkRatio >= 0.25) score += 2;
    else if (darkRatio >= 0.15) score += 1;

    // 指標B: 左端スパイク (0〜2 / 3〜15) ※微小点での誤検知を防ぐため clipRatio 最低3%以上
    const strongSpike = clipRatio >= 0.05 && spikeRatio >= 1.8;
    const mildSpike = clipRatio >= 0.03 && spikeRatio >= 1.0;
    if (strongSpike) score += 2;
    else if (mildSpike) score += 1;

    // 指標C: 全体露出不足（中央値・平均輝度）
    const underExposed = medianLuma <= 40 || meanLuma <= 45;
    if (underExposed) score += 2;
    else if (medianLuma <= 60) score += 1;

    // 意図的な暗い画像（暗部は多いが左端に向かってなだらかに落ちている）への過検知緩和
    const isSmoothDark = darkRatio >= 0.15 && !mildSpike && !underExposed && spikeRatio < 0.6;

    let level = 'ok';
    let badge = '良好';
    let title = '暗さはいい感じです';
    let detail = '大きな黒つぶれの心配はなさそうです。';

    if (!isSmoothDark && (score >= 3 || (darkRatio >= 0.15 && strongSpike) || (underExposed && darkRatio >= 0.20))) {
      level = 'warning';
      badge = '要注意';
      if (underExposed) {
        title = '全体的に暗すぎるかも';
        detail = '印刷で暗部が沈みやすいです。スクリーン強度やシャドウ持ち上げを上げてみてください。';
      } else if (strongSpike || (mildSpike && clipRatio >= 0.05)) {
        title = '暗い部分が潰れやすいかも';
        detail = '真っ黒付近に偏っています。シャドウ持ち上げやスクリーン強度で少し明るくすると安心です。';
      } else {
        title = '暗いエリアが広めです';
        detail = '印刷で細部が潰れやすいです。気になるときはシャドウ持ち上げをお試しください。';
      }
    } else if (score >= 2 || darkRatio >= 0.15 || mildSpike || underExposed) {
      level = 'caution';
      badge = 'やや暗め';
      if (isSmoothDark) {
        title = '少し暗めかもしれません';
        detail = '階調はなめらかですが、沈みやすく感じるときはシャドウ持ち上げで軽く整えてください。';
      } else if (mildSpike) {
        title = '一部が潰れやすいかも';
        detail = '真っ黒付近にやや偏りがあります。細部を残したいときはシャドウ持ち上げをお試しください。';
      } else {
        title = '少し暗めかもしれません';
        detail = '印刷でやや暗く出ることがあります。必要ならシャドウ持ち上げで軽く整えてください。';
      }
    }

    return {
      level,
      badge,
      title,
      detail,
      darkRatio,
      clipRatio,
      spikeRatio,
      medianLuma,
      meanLuma,
      score,
    };
  }

  /**
   * 自動補正アルゴリズム（「空の色飛び」基準）
   * 1. 元画像で輝度250以上の極端に明るい領域を解析から除外
   * 2. 残りピクセルの上位 N%（デフォルト 3%）に位置する輝度 x_target を抽出
   * 3. x_target が白丸め閾値 T に到達する p = ln(1 - T) / ln(1 - x_target) を逆算
   * 4. p を [1.0, 3.0] にクランプし、スクリーン強度 (0〜200%) を算出
   *
   * @param {Uint32Array} histogram 256階調ヒストグラム
   * @param {number} [whiteThreshold=250] 白の丸め込み閾値 (235〜255)
   * @param {number} [topPercent=3] ハイライト上位パーセンタイル (2〜5 推奨)
   * @returns {{ screenStrength: number, p: number, targetLuminance: number, analyzedRatio: number }}
   */
  function computeAutoCorrection(histogram, whiteThreshold = 250, topPercent = 3) {
    let totalPixels = 0;
    let remainingPixels = 0;

    for (let i = 0; i < 256; i++) {
      totalPixels += histogram[i];
      if (i < AUTO_EXCLUDE_THRESHOLD) {
        remainingPixels += histogram[i];
      }
    }

    // ほぼ全体がすでに白 (250以上) の場合は補正不要
    if (remainingPixels === 0 || totalPixels === 0) {
      return {
        screenStrength: 0,
        p: 1.0,
        targetLuminance: 255,
        analyzedRatio: 0,
      };
    }

    // 上位 N% に達する輝度ビンを上から走査
    const targetRank = Math.max(1, Math.ceil(remainingPixels * (topPercent / 100.0)));
    let cumulative = 0;
    let yTarget = 0;

    for (let i = AUTO_EXCLUDE_THRESHOLD - 1; i >= 0; i--) {
      cumulative += histogram[i];
      if (cumulative >= targetRank) {
        yTarget = i;
        break;
      }
    }

    const xTarget = yTarget / 255.0;
    // whiteThreshold が 255 のときは ln(1 - 1) = -Infinity になるため 250/255 相当の基準で安全に算出
    const effectiveThresholdByte = whiteThreshold >= 255 ? 250 : clamp(whiteThreshold, 200, 254);
    const T = effectiveThresholdByte / 255.0;

    let p = 1.0;
    if (yTarget <= 0) {
      // 真っ暗な画像（全ピクセル0）の場合は安全に補正なし
      p = 1.0;
    } else if (xTarget >= T) {
      // すでにターゲット輝度が白丸め閾値以上なので補正不要
      p = 1.0;
    } else {
      const rawP = Math.log(1.0 - T) / Math.log(1.0 - xTarget);
      p = clamp(rawP, AUTO_P_MIN, AUTO_P_MAX);
    }

    const screenStrength = clamp(Math.round((p - 1.0) * 100), 0, 200);
    const quantizedP = 1.0 + screenStrength / 100.0;

    return {
      screenStrength,
      p: quantizedP,
      targetLuminance: yTarget,
      analyzedRatio: remainingPixels / totalPixels,
    };
  }

  /**
   * 総スクリーン強度 S と調整層割合 r (%) から2層の強度を算出する
   * @param {number} screenStrength 総スクリーン強度 (0〜300)
   * @param {number} splitRatio 調整層の割合 (0〜100, %)
   * @returns {{ total: number, mask: number, base: number }}
   */
  function computeSplitStrengths(screenStrength = 0, splitRatio = 50) {
    const total = clamp(screenStrength, 0, 300);
    const ratio = clamp(splitRatio, 0, 100);
    const mask = total * (ratio / 100.0);
    const base = total - mask;
    return { total, mask, base };
  }

  /**
   * 事前解析済みバッファに LUT（単一、またはデュアルLUT＋マスク補間）を高速適用し、出力 ImageData に書き込む
   * @param {Object} opts
   * @param {Uint8Array} opts.grayBuffer
   * @param {Uint8ClampedArray} opts.compositedRGBA
   * @param {Uint8Array} opts.lut 総強度 LUT (lutFull)
   * @param {Uint8Array|null} [opts.lutBase=null] ベース強度 LUT（部分消し込みON時）
   * @param {Uint8Array|null} [opts.maskBuffer=null] マスク値バッファ (0〜255, 255=全適用, 0=ベース層のみ)
   * @param {boolean} [opts.showMaskOverlay=false] 削った領域を半透明シアンで可視化
   * @param {boolean} opts.grayscale
   * @param {boolean} opts.showHighlight 白飛び(255)オーバーレイ表示
   * @param {Uint8Array|null} [opts.cropMask=null] 傾き補正トリミング内の有効ピクセルマスク (1=集計対象, 0=切り抜き外)
   * @param {Uint8ClampedArray} opts.destRGBA 出力先 ImageData.data
   * @returns {{ clippedCount: number, clippedRatio: number, outputHistogram: Uint32Array }}
   */
  function applyLUTToBuffers({
    grayBuffer,
    opaqueMask = null,
    cropMask = null,
    compositedRGBA,
    lut,
    lutBase = null,
    maskBuffer = null,
    showMaskOverlay = false,
    grayscale,
    showHighlight,
    destRGBA,
  }) {
    const pixelCount = grayBuffer.length;
    let clippedCount = 0;
    let countedPixels = cropMask ? 0 : pixelCount;
    const outputHistogram = new Uint32Array(256);

    // 既存パス（部分消し込み OFF 時）
    if (!lutBase || !maskBuffer) {
      if (grayscale) {
        if (showHighlight) {
          for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
            const v = lut[grayBuffer[i]];
            const inCrop = !cropMask || cropMask[i] === 1;
            if (inCrop) {
              if (cropMask) countedPixels++;
              if (!opaqueMask || opaqueMask[i]) outputHistogram[v]++;
              if (v === 255) clippedCount++;
            }
            if (v === 255) {
              destRGBA[j] = 255;
              destRGBA[j + 1] = 45;
              destRGBA[j + 2] = 85;
              destRGBA[j + 3] = 255;
            } else {
              destRGBA[j] = v;
              destRGBA[j + 1] = v;
              destRGBA[j + 2] = v;
              destRGBA[j + 3] = 255;
            }
          }
        } else {
          for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
            const v = lut[grayBuffer[i]];
            if (!cropMask || cropMask[i] === 1) {
              if (cropMask) countedPixels++;
              if (!opaqueMask || opaqueMask[i]) outputHistogram[v]++;
              if (v === 255) clippedCount++;
            }
            destRGBA[j] = v;
            destRGBA[j + 1] = v;
            destRGBA[j + 2] = v;
            destRGBA[j + 3] = 255;
          }
        }
      } else {
        if (showHighlight) {
          for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
            const r = lut[compositedRGBA[j]];
            const g = lut[compositedRGBA[j + 1]];
            const b = lut[compositedRGBA[j + 2]];
            const isClipped = r === 255 && g === 255 && b === 255;
            if (!cropMask || cropMask[i] === 1) {
              if (cropMask) countedPixels++;
              if (!opaqueMask || opaqueMask[i]) {
                outputHistogram[(LUMA_R * r + LUMA_G * g + LUMA_B * b + 0.5) | 0]++;
              }
              if (isClipped) clippedCount++;
            }
            if (isClipped) {
              destRGBA[j] = 255;
              destRGBA[j + 1] = 45;
              destRGBA[j + 2] = 85;
              destRGBA[j + 3] = 255;
            } else {
              destRGBA[j] = r;
              destRGBA[j + 1] = g;
              destRGBA[j + 2] = b;
              destRGBA[j + 3] = 255;
            }
          }
        } else {
          for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
            const r = lut[compositedRGBA[j]];
            const g = lut[compositedRGBA[j + 1]];
            const b = lut[compositedRGBA[j + 2]];
            if (!cropMask || cropMask[i] === 1) {
              if (cropMask) countedPixels++;
              if (!opaqueMask || opaqueMask[i]) {
                outputHistogram[(LUMA_R * r + LUMA_G * g + LUMA_B * b + 0.5) | 0]++;
              }
              if (r === 255 && g === 255 && b === 255) clippedCount++;
            }
            destRGBA[j] = r;
            destRGBA[j + 1] = g;
            destRGBA[j + 2] = b;
            destRGBA[j + 3] = 255;
          }
        }
      }

      return {
        clippedCount,
        clippedRatio: countedPixels > 0 ? clippedCount / countedPixels : 0,
        outputHistogram,
      };
    }

    // デュアル LUT 整数ブレンドパス（部分消し込み ON 時）
    if (grayscale) {
      for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
        const idx = grayBuffer[i];
        const m = maskBuffer[i];
        const v =
          m === 255
            ? lut[idx]
            : m === 0
            ? lutBase[idx]
            : ((lutBase[idx] * (255 - m) + lut[idx] * m + 127) / 255) | 0;

        if (!cropMask || cropMask[i] === 1) {
          if (cropMask) countedPixels++;
          if (!opaqueMask || opaqueMask[i]) outputHistogram[v]++;
          if (v === 255) clippedCount++;
        }

        let outR = v;
        let outG = v;
        let outB = v;

        if (v === 255 && showHighlight) {
          outR = 255;
          outG = 45;
          outB = 85;
        }

        // マスク表示オーバーレイ（削った領域を半透明シアン rgba(14, 165, 233, ...) で可視化）
        if (showMaskOverlay && m < 255) {
          const alpha = (((255 - m) * 122 + 127) / 255) | 0;
          const inv = 255 - alpha;
          outR = ((outR * inv + 14 * alpha + 127) / 255) | 0;
          outG = ((outG * inv + 165 * alpha + 127) / 255) | 0;
          outB = ((outB * inv + 233 * alpha + 127) / 255) | 0;
        }

        destRGBA[j] = outR;
        destRGBA[j + 1] = outG;
        destRGBA[j + 2] = outB;
        destRGBA[j + 3] = 255;
      }
    } else {
      for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
        const m = maskBuffer[i];
        const rIdx = compositedRGBA[j];
        const gIdx = compositedRGBA[j + 1];
        const bIdx = compositedRGBA[j + 2];

        let r;
        let g;
        let b;
        if (m === 255) {
          r = lut[rIdx];
          g = lut[gIdx];
          b = lut[bIdx];
        } else if (m === 0) {
          r = lutBase[rIdx];
          g = lutBase[gIdx];
          b = lutBase[bIdx];
        } else {
          const invM = 255 - m;
          r = ((lutBase[rIdx] * invM + lut[rIdx] * m + 127) / 255) | 0;
          g = ((lutBase[gIdx] * invM + lut[gIdx] * m + 127) / 255) | 0;
          b = ((lutBase[bIdx] * invM + lut[bIdx] * m + 127) / 255) | 0;
        }

        const isClipped = r === 255 && g === 255 && b === 255;
        if (!cropMask || cropMask[i] === 1) {
          if (cropMask) countedPixels++;
          if (!opaqueMask || opaqueMask[i]) {
            outputHistogram[(LUMA_R * r + LUMA_G * g + LUMA_B * b + 0.5) | 0]++;
          }
          if (isClipped) clippedCount++;
        }

        let outR = r;
        let outG = g;
        let outB = b;

        if (isClipped && showHighlight) {
          outR = 255;
          outG = 45;
          outB = 85;
        }

        if (showMaskOverlay && m < 255) {
          const alpha = (((255 - m) * 122 + 127) / 255) | 0;
          const inv = 255 - alpha;
          outR = ((outR * inv + 14 * alpha + 127) / 255) | 0;
          outG = ((outG * inv + 165 * alpha + 127) / 255) | 0;
          outB = ((outB * inv + 233 * alpha + 127) / 255) | 0;
        }

        destRGBA[j] = outR;
        destRGBA[j + 1] = outG;
        destRGBA[j + 2] = outB;
        destRGBA[j + 3] = 255;
      }
    }

    return {
      clippedCount,
      clippedRatio: countedPixels > 0 ? clippedCount / countedPixels : 0,
      outputHistogram,
    };
  }

  /**
   * 傾き補正トリミング後に残るピクセルを 1、切り落とされる外側領域を 0 とするマスクを生成する
   * @param {number} width
   * @param {number} height
   * @param {{ isRotated: boolean, angleRad: number, cropW: number, cropH: number }} geom
   * @returns {Uint8Array|null}
   */
  function buildTiltCropMask(width, height, geom) {
    if (!geom || !geom.isRotated) return null;
    const mask = new Uint8Array(width * height);
    const cx = (width - 1) * 0.5;
    const cy = (height - 1) * 0.5;
    const halfW = geom.cropW * 0.5;
    const halfH = geom.cropH * 0.5;
    const cosT = Math.cos(geom.angleRad);
    const sinT = Math.sin(geom.angleRad);

    for (let y = 0; y < height; y++) {
      const dy = y - cy;
      let rx = -cx * cosT - dy * sinT;
      let ry = -cx * sinT + dy * cosT;
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        if (rx >= -halfW && rx <= halfW && ry >= -halfH && ry <= halfH) {
          mask[rowOffset + x] = 1;
        }
        rx += cosT;
        ry += sinT;
      }
    }
    return mask;
  }

  /**
   * 傾き補正時の自動トリミング幾何（余白が入らない最大内接矩形）を算出する
   * - keep-aspect: 元と同じアスペクト比を維持する最大内接矩形 k = 1 / (cos|θ| + max(W/H, H/W) * sin|θ|)
   * - max-area:    アスペクト比を固定せず、余白を含まない最大面積の内接矩形
   * @param {number} width 元画像幅
   * @param {number} height 元画像高さ
   * @param {number} angleDeg 回転角度 (度, 時計回り正)
   * @param {'keep-aspect'|'max-area'} [cropMode='keep-aspect']
   */
  function computeTiltCropGeometry(width, height, angleDeg = 0, cropMode = 'keep-aspect') {
    const W = Math.max(1, Number(width) || 1);
    const H = Math.max(1, Number(height) || 1);
    const deg = Number(angleDeg) || 0;
    const absDeg = Math.abs(deg);

    if (absDeg < 1e-6) {
      return {
        angleDeg: 0,
        angleRad: 0,
        cropMode,
        cropW: W,
        cropH: H,
        outW: Math.round(W),
        outH: Math.round(H),
        k: 1,
        zoom: 1,
        areaRatio: 1,
        isRotated: false,
      };
    }

    const rad = (deg * Math.PI) / 180;
    const alpha = Math.min((absDeg * Math.PI) / 180, (44.9 * Math.PI) / 180);
    const cosA = Math.cos(alpha);
    const sinA = Math.sin(alpha);

    let cropW;
    let cropH;

    if (cropMode === 'max-area') {
      const isPortrait = H > W;
      const wLong = isPortrait ? H : W;
      const hShort = isPortrait ? W : H;
      const sin2A = Math.sin(2 * alpha);
      const cos2A = Math.cos(2 * alpha);

      let outLong;
      let outShort;
      if (sin2A >= hShort / wLong) {
        // 細長画像・大きめ角度：短辺の2辺に接する最大面積解
        outLong = hShort / (2 * sinA);
        outShort = hShort / (2 * cosA);
      } else {
        // 通常領域：4頂点が4辺すべてに接する解
        outLong = (wLong * cosA - hShort * sinA) / cos2A;
        outShort = (hShort * cosA - wLong * sinA) / cos2A;
      }

      if (isPortrait) {
        cropW = Math.max(1, outShort);
        cropH = Math.max(1, outLong);
      } else {
        cropW = Math.max(1, outLong);
        cropH = Math.max(1, outShort);
      }
    } else {
      const aspect = Math.max(W / H, H / W);
      const k = 1 / (cosA + aspect * sinA);
      cropW = Math.max(1, W * k);
      cropH = Math.max(1, H * k);
    }

    // 回転境界外の余白ピクセルを絶対に拾わないよう切り捨て（アップサンプリング禁止）
    const outW = Math.max(1, Math.min(Math.round(W), Math.floor(cropW)));
    const outH = Math.max(1, Math.min(Math.round(H), Math.floor(cropH)));
    const kEff = Math.min(cropW / W, cropH / H);
    const areaRatio = clamp((cropW * cropH) / (W * H), 0, 1);

    return {
      angleDeg: deg,
      angleRad: rad,
      cropMode,
      cropW,
      cropH,
      outW,
      outH,
      k: kEff,
      zoom: kEff > 0 ? 1 / kEff : 1,
      areaRatio,
      isRotated: true,
    };
  }

  /**
   * 極端に細長い画像で切り抜き領域が破綻しないための安全な最大調整角度（度）を算出する
   * - 短辺が minShortPx（通常100px、元画像が200px未満なら元短辺の50%）を下回らない
   * - keep-aspect 時は縮小率 k >= 0.30 を下回らない
   */
  function computeMaxSafeTiltAngle(width, height, requestedMaxDeg = 15, cropMode = 'keep-aspect') {
    const W = Math.max(1, Number(width) || 1);
    const H = Math.max(1, Number(height) || 1);
    const maxReq = clamp(Number(requestedMaxDeg) || 15, 0.5, 44);
    const minDim = Math.min(W, H);
    const minShortPx = Math.min(100, Math.max(1, Math.floor(minDim * 0.5)));

    const isSafe = (deg) => {
      const g = computeTiltCropGeometry(W, H, deg, cropMode);
      if (g.outW < minShortPx || g.outH < minShortPx) return false;
      if (cropMode === 'keep-aspect' && g.k < 0.30) return false;
      return true;
    };

    if (isSafe(maxReq)) {
      return {
        maxAngleDeg: maxReq,
        isRestricted: false,
        minShortPx,
      };
    }

    let lo = 0;
    let hi = maxReq;
    for (let iter = 0; iter < 22; iter++) {
      const mid = (lo + hi) * 0.5;
      if (isSafe(mid)) lo = mid;
      else hi = mid;
    }

    // 0.1° 単位で切り下げ、極小値でも最低 0.5° は確保（微小画像除く）
    const quantized = Math.floor(lo * 10) / 10;
    const safeDeg = Math.max(minDim >= 4 ? 0.5 : 0, Math.min(maxReq, quantized));

    return {
      maxAngleDeg: safeDeg,
      isRestricted: safeDeg < maxReq - 0.05,
      minShortPx,
    };
  }

  // ===== Bicubic (Catmull-Rom, a = -0.5) 補間用 事前計算テーブル =====
  const BICUBIC_LUT_STEPS = 1024;
  let bicubicWeightTable = null;

  function getBicubicWeightTable() {
    if (bicubicWeightTable) return bicubicWeightTable;
    const table = new Float32Array(BICUBIC_LUT_STEPS * 4);
    const cubic = (d) => {
      if (d < 1) return (1.5 * d - 2.5) * d * d + 1.0;
      if (d < 2) return ((-0.5 * d + 2.5) * d - 4.0) * d + 2.0;
      return 0.0;
    };
    for (let i = 0; i < BICUBIC_LUT_STEPS; i++) {
      const t = i / BICUBIC_LUT_STEPS;
      const base = i * 4;
      table[base] = cubic(1 + t);
      table[base + 1] = cubic(t);
      table[base + 2] = cubic(1 - t);
      table[base + 3] = cubic(2 - t);
    }
    bicubicWeightTable = table;
    return table;
  }

  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  /**
   * 1チャンネル（グレースケール）画像を Catmull-Rom Bicubic 補間で回転＋中央トリミングする（非同期チャンク実行）
   */
  async function resampleRotatedBicubicGray(srcGray, srcW, srcH, outW, outH, angleRad, onProgress) {
    const outGray = new Uint8Array(outW * outH);
    const weights = getBicubicWeightTable();
    const cosT = Math.cos(angleRad);
    const sinT = Math.sin(angleRad);
    const srcCx = (srcW - 1) * 0.5;
    const srcCy = (srcH - 1) * 0.5;
    const outCx = (outW - 1) * 0.5;
    const outCy = (outH - 1) * 0.5;
    const maxX = srcW - 1;
    const maxY = srcH - 1;
    const safeMaxX = srcW - 3;
    const safeMaxY = srcH - 3;

    let lastYield = performance.now();

    for (let oy = 0; oy < outH; oy++) {
      const dy = oy - outCy;
      let sx = srcCx - outCx * cosT + dy * sinT;
      let sy = srcCy + outCx * sinT + dy * cosT;
      const dstRow = oy * outW;

      for (let ox = 0; ox < outW; ox++) {
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        const tx = sx - ix;
        const ty = sy - iy;

        const lx = (tx >= 1 ? BICUBIC_LUT_STEPS - 1 : (tx * BICUBIC_LUT_STEPS) | 0) << 2;
        const ly = (ty >= 1 ? BICUBIC_LUT_STEPS - 1 : (ty * BICUBIC_LUT_STEPS) | 0) << 2;

        const wx0 = weights[lx];
        const wx1 = weights[lx + 1];
        const wx2 = weights[lx + 2];
        const wx3 = weights[lx + 3];

        const wy0 = weights[ly];
        const wy1 = weights[ly + 1];
        const wy2 = weights[ly + 2];
        const wy3 = weights[ly + 3];

        let val;
        if (ix >= 1 && ix <= safeMaxX && iy >= 1 && iy <= safeMaxY) {
          const r0 = (iy - 1) * srcW + ix - 1;
          const r1 = r0 + srcW;
          const r2 = r1 + srcW;
          const r3 = r2 + srcW;

          val =
            wy0 * (wx0 * srcGray[r0] + wx1 * srcGray[r0 + 1] + wx2 * srcGray[r0 + 2] + wx3 * srcGray[r0 + 3]) +
            wy1 * (wx0 * srcGray[r1] + wx1 * srcGray[r1 + 1] + wx2 * srcGray[r1 + 2] + wx3 * srcGray[r1 + 3]) +
            wy2 * (wx0 * srcGray[r2] + wx1 * srcGray[r2 + 1] + wx2 * srcGray[r2 + 2] + wx3 * srcGray[r2 + 3]) +
            wy3 * (wx0 * srcGray[r3] + wx1 * srcGray[r3 + 1] + wx2 * srcGray[r3 + 2] + wx3 * srcGray[r3 + 3]);
        } else {
          const c0 = ix - 1 < 0 ? 0 : ix - 1 > maxX ? maxX : ix - 1;
          const c1 = ix < 0 ? 0 : ix > maxX ? maxX : ix;
          const c2 = ix + 1 < 0 ? 0 : ix + 1 > maxX ? maxX : ix + 1;
          const c3 = ix + 2 < 0 ? 0 : ix + 2 > maxX ? maxX : ix + 2;

          const y0 = (iy - 1 < 0 ? 0 : iy - 1 > maxY ? maxY : iy - 1) * srcW;
          const y1 = (iy < 0 ? 0 : iy > maxY ? maxY : iy) * srcW;
          const y2 = (iy + 1 < 0 ? 0 : iy + 1 > maxY ? maxY : iy + 1) * srcW;
          const y3 = (iy + 2 < 0 ? 0 : iy + 2 > maxY ? maxY : iy + 2) * srcW;

          val =
            wy0 * (wx0 * srcGray[y0 + c0] + wx1 * srcGray[y0 + c1] + wx2 * srcGray[y0 + c2] + wx3 * srcGray[y0 + c3]) +
            wy1 * (wx0 * srcGray[y1 + c0] + wx1 * srcGray[y1 + c1] + wx2 * srcGray[y1 + c2] + wx3 * srcGray[y1 + c3]) +
            wy2 * (wx0 * srcGray[y2 + c0] + wx1 * srcGray[y2 + c1] + wx2 * srcGray[y2 + c2] + wx3 * srcGray[y2 + c3]) +
            wy3 * (wx0 * srcGray[y3 + c0] + wx1 * srcGray[y3 + c1] + wx2 * srcGray[y3 + c2] + wx3 * srcGray[y3 + c3]);
        }

        outGray[dstRow + ox] = val <= 0 ? 0 : val >= 255 ? 255 : (val + 0.5) | 0;

        sx += cosT;
        sy -= sinT;
      }

      if ((oy & 31) === 31 && performance.now() - lastYield > 20) {
        if (onProgress) onProgress((oy + 1) / outH);
        await yieldToBrowser();
        lastYield = performance.now();
      }
    }

    if (onProgress) onProgress(1);
    return outGray;
  }

  /**
   * 3チャンネル（RGBA, RGBのみ補間）画像を Catmull-Rom Bicubic 補間で回転＋中央トリミングする（非同期チャンク実行）
   */
  async function resampleRotatedBicubicRGB(srcRGBA, srcW, srcH, outW, outH, angleRad, onProgress) {
    const outRGBA = new Uint8ClampedArray(outW * outH * 4);
    const weights = getBicubicWeightTable();
    const cosT = Math.cos(angleRad);
    const sinT = Math.sin(angleRad);
    const srcCx = (srcW - 1) * 0.5;
    const srcCy = (srcH - 1) * 0.5;
    const outCx = (outW - 1) * 0.5;
    const outCy = (outH - 1) * 0.5;
    const maxX = srcW - 1;
    const maxY = srcH - 1;
    const safeMaxX = srcW - 3;
    const safeMaxY = srcH - 3;
    const stride = srcW * 4;

    let lastYield = performance.now();

    for (let oy = 0; oy < outH; oy++) {
      const dy = oy - outCy;
      let sx = srcCx - outCx * cosT + dy * sinT;
      let sy = srcCy + outCx * sinT + dy * cosT;
      let dstIdx = oy * outW * 4;

      for (let ox = 0; ox < outW; ox++) {
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        const tx = sx - ix;
        const ty = sy - iy;

        const lx = (tx >= 1 ? BICUBIC_LUT_STEPS - 1 : (tx * BICUBIC_LUT_STEPS) | 0) << 2;
        const ly = (ty >= 1 ? BICUBIC_LUT_STEPS - 1 : (ty * BICUBIC_LUT_STEPS) | 0) << 2;

        const wx0 = weights[lx];
        const wx1 = weights[lx + 1];
        const wx2 = weights[lx + 2];
        const wx3 = weights[lx + 3];

        const wy0 = weights[ly];
        const wy1 = weights[ly + 1];
        const wy2 = weights[ly + 2];
        const wy3 = weights[ly + 3];

        let rVal;
        let gVal;
        let bVal;

        if (ix >= 1 && ix <= safeMaxX && iy >= 1 && iy <= safeMaxY) {
          const p0 = (iy - 1) * stride + (ix - 1) * 4;
          const p1 = p0 + stride;
          const p2 = p1 + stride;
          const p3 = p2 + stride;

          rVal =
            wy0 * (wx0 * srcRGBA[p0] + wx1 * srcRGBA[p0 + 4] + wx2 * srcRGBA[p0 + 8] + wx3 * srcRGBA[p0 + 12]) +
            wy1 * (wx0 * srcRGBA[p1] + wx1 * srcRGBA[p1 + 4] + wx2 * srcRGBA[p1 + 8] + wx3 * srcRGBA[p1 + 12]) +
            wy2 * (wx0 * srcRGBA[p2] + wx1 * srcRGBA[p2 + 4] + wx2 * srcRGBA[p2 + 8] + wx3 * srcRGBA[p2 + 12]) +
            wy3 * (wx0 * srcRGBA[p3] + wx1 * srcRGBA[p3 + 4] + wx2 * srcRGBA[p3 + 8] + wx3 * srcRGBA[p3 + 12]);

          gVal =
            wy0 * (wx0 * srcRGBA[p0 + 1] + wx1 * srcRGBA[p0 + 5] + wx2 * srcRGBA[p0 + 9] + wx3 * srcRGBA[p0 + 13]) +
            wy1 * (wx0 * srcRGBA[p1 + 1] + wx1 * srcRGBA[p1 + 5] + wx2 * srcRGBA[p1 + 9] + wx3 * srcRGBA[p1 + 13]) +
            wy2 * (wx0 * srcRGBA[p2 + 1] + wx1 * srcRGBA[p2 + 5] + wx2 * srcRGBA[p2 + 9] + wx3 * srcRGBA[p2 + 13]) +
            wy3 * (wx0 * srcRGBA[p3 + 1] + wx1 * srcRGBA[p3 + 5] + wx2 * srcRGBA[p3 + 9] + wx3 * srcRGBA[p3 + 13]);

          bVal =
            wy0 * (wx0 * srcRGBA[p0 + 2] + wx1 * srcRGBA[p0 + 6] + wx2 * srcRGBA[p0 + 10] + wx3 * srcRGBA[p0 + 14]) +
            wy1 * (wx0 * srcRGBA[p1 + 2] + wx1 * srcRGBA[p1 + 6] + wx2 * srcRGBA[p1 + 10] + wx3 * srcRGBA[p1 + 14]) +
            wy2 * (wx0 * srcRGBA[p2 + 2] + wx1 * srcRGBA[p2 + 6] + wx2 * srcRGBA[p2 + 10] + wx3 * srcRGBA[p2 + 14]) +
            wy3 * (wx0 * srcRGBA[p3 + 2] + wx1 * srcRGBA[p3 + 6] + wx2 * srcRGBA[p3 + 10] + wx3 * srcRGBA[p3 + 14]);
        } else {
          const c0 = (ix - 1 < 0 ? 0 : ix - 1 > maxX ? maxX : ix - 1) * 4;
          const c1 = (ix < 0 ? 0 : ix > maxX ? maxX : ix) * 4;
          const c2 = (ix + 1 < 0 ? 0 : ix + 1 > maxX ? maxX : ix + 1) * 4;
          const c3 = (ix + 2 < 0 ? 0 : ix + 2 > maxX ? maxX : ix + 2) * 4;

          const y0 = (iy - 1 < 0 ? 0 : iy - 1 > maxY ? maxY : iy - 1) * stride;
          const y1 = (iy < 0 ? 0 : iy > maxY ? maxY : iy) * stride;
          const y2 = (iy + 1 < 0 ? 0 : iy + 1 > maxY ? maxY : iy + 1) * stride;
          const y3 = (iy + 2 < 0 ? 0 : iy + 2 > maxY ? maxY : iy + 2) * stride;

          rVal =
            wy0 * (wx0 * srcRGBA[y0 + c0] + wx1 * srcRGBA[y0 + c1] + wx2 * srcRGBA[y0 + c2] + wx3 * srcRGBA[y0 + c3]) +
            wy1 * (wx0 * srcRGBA[y1 + c0] + wx1 * srcRGBA[y1 + c1] + wx2 * srcRGBA[y1 + c2] + wx3 * srcRGBA[y1 + c3]) +
            wy2 * (wx0 * srcRGBA[y2 + c0] + wx1 * srcRGBA[y2 + c1] + wx2 * srcRGBA[y2 + c2] + wx3 * srcRGBA[y2 + c3]) +
            wy3 * (wx0 * srcRGBA[y3 + c0] + wx1 * srcRGBA[y3 + c1] + wx2 * srcRGBA[y3 + c2] + wx3 * srcRGBA[y3 + c3]);

          gVal =
            wy0 * (wx0 * srcRGBA[y0 + c0 + 1] + wx1 * srcRGBA[y0 + c1 + 1] + wx2 * srcRGBA[y0 + c2 + 1] + wx3 * srcRGBA[y0 + c3 + 1]) +
            wy1 * (wx0 * srcRGBA[y1 + c0 + 1] + wx1 * srcRGBA[y1 + c1 + 1] + wx2 * srcRGBA[y1 + c2 + 1] + wx3 * srcRGBA[y1 + c3 + 1]) +
            wy2 * (wx0 * srcRGBA[y2 + c0 + 1] + wx1 * srcRGBA[y2 + c1 + 1] + wx2 * srcRGBA[y2 + c2 + 1] + wx3 * srcRGBA[y2 + c3 + 1]) +
            wy3 * (wx0 * srcRGBA[y3 + c0 + 1] + wx1 * srcRGBA[y3 + c1 + 1] + wx2 * srcRGBA[y3 + c2 + 1] + wx3 * srcRGBA[y3 + c3 + 1]);

          bVal =
            wy0 * (wx0 * srcRGBA[y0 + c0 + 2] + wx1 * srcRGBA[y0 + c1 + 2] + wx2 * srcRGBA[y0 + c2 + 2] + wx3 * srcRGBA[y0 + c3 + 2]) +
            wy1 * (wx0 * srcRGBA[y1 + c0 + 2] + wx1 * srcRGBA[y1 + c1 + 2] + wx2 * srcRGBA[y1 + c2 + 2] + wx3 * srcRGBA[y1 + c3 + 2]) +
            wy2 * (wx0 * srcRGBA[y2 + c0 + 2] + wx1 * srcRGBA[y2 + c1 + 2] + wx2 * srcRGBA[y2 + c2 + 2] + wx3 * srcRGBA[y2 + c3 + 2]) +
            wy3 * (wx0 * srcRGBA[y3 + c0 + 2] + wx1 * srcRGBA[y3 + c1 + 2] + wx2 * srcRGBA[y3 + c2 + 2] + wx3 * srcRGBA[y3 + c3 + 2]);
        }

        outRGBA[dstIdx] = rVal <= 0 ? 0 : rVal >= 255 ? 255 : (rVal + 0.5) | 0;
        outRGBA[dstIdx + 1] = gVal <= 0 ? 0 : gVal >= 255 ? 255 : (gVal + 0.5) | 0;
        outRGBA[dstIdx + 2] = bVal <= 0 ? 0 : bVal >= 255 ? 255 : (bVal + 0.5) | 0;
        outRGBA[dstIdx + 3] = 255;
        dstIdx += 4;

        sx += cosT;
        sy -= sinT;
      }

      if ((oy & 31) === 31 && performance.now() - lastYield > 20) {
        if (onProgress) onProgress((oy + 1) / outH);
        await yieldToBrowser();
        lastYield = performance.now();
      }
    }

    if (onProgress) onProgress(1);
    return outRGBA;
  }

  /**
   * フル解像度画像に（傾き補正がある場合は Catmull-Rom Bicubic 回転・自動トリミング後に）
   * LUT（またはデュアル LUT ＋ 拡大マスク補間）を適用して Blob（PNG または JPEG）を生成する
   * ※ 角度 0° のときは回転・リサンプリングを完全にスキップし既存パスで無劣化処理する
   * @param {HTMLImageElement|ImageBitmap} source
   * @param {Object} params
   * @param {number} params.screenStrength
   * @param {number} params.whiteThreshold
   * @param {number} params.shadowLift
   * @param {boolean} params.grayscale
   * @param {boolean} [params.splitLayerEnabled=false]
   * @param {number} [params.splitRatio=50]
   * @param {HTMLCanvasElement|null} [params.maskCanvas=null]
   * @param {number} [params.tiltAngle=0] 傾き補正角度（度）
   * @param {'keep-aspect'|'max-area'} [params.tiltCropMode='keep-aspect']
   * @param {(progress: number) => void} [params.onProgress]
   * @param {string} params.mimeType 'image/png' | 'image/jpeg'
   * @param {number} params.jpegQuality 0.5〜1.0
   * @returns {Promise<Blob>}
   */
  async function renderFullResolutionBlob(source, params) {
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    const tiltAngle = Number(params.tiltAngle) || 0;
    const tiltCropMode = params.tiltCropMode || 'keep-aspect';
    const hasTilt = Math.abs(tiltAngle) >= 1e-6;
    const onProgress = typeof params.onProgress === 'function' ? params.onProgress : null;

    const srcCanvas = document.createElement('canvas');
    let outCanvas = null;
    let maskTmp = null;

    const releaseCanvas = (canvas) => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    try {
      srcCanvas.width = srcW;
      srcCanvas.height = srcH;
      const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
      if (!srcCtx) {
        throw new Error('書き出し用キャンバスの初期化に失敗しました（画像サイズが大きすぎる可能性があります）。');
      }

      // 白紙背景に描画（透過画像を白黒印刷した際の背景を完全な紙白にし、回転時の黒フチも防止）
      srcCtx.fillStyle = '#ffffff';
      srcCtx.fillRect(0, 0, srcW, srcH);
      srcCtx.drawImage(source, 0, 0, srcW, srcH);

      const lutFull = buildLUT({
        screenStrength: params.screenStrength,
        whiteThreshold: params.whiteThreshold,
        shadowLift: params.shadowLift,
      });
      const useSplitMask = Boolean(params.splitLayerEnabled && params.maskCanvas);

      let lutBase = null;
      if (useSplitMask) {
        const { base: baseStrength } = computeSplitStrengths(
          params.screenStrength,
          params.splitRatio !== undefined ? params.splitRatio : 50
        );
        lutBase = buildLUT({
          screenStrength: baseStrength,
          whiteThreshold: params.whiteThreshold,
          shadowLift: params.shadowLift,
        });
      }

      if (!hasTilt) {
        // 0° パススルー：回転・リサンプリングを完全スキップ（既存1:1処理）
        outCanvas = srcCanvas;
        const imageData = srcCtx.getImageData(0, 0, srcW, srcH);
        const data = imageData.data;

        if (!useSplitMask) {
          if (params.grayscale) {
            for (let j = 0; j < data.length; j += 4) {
              const y = Math.round(LUMA_R * data[j] + LUMA_G * data[j + 1] + LUMA_B * data[j + 2]);
              const v = lutFull[y];
              data[j] = v;
              data[j + 1] = v;
              data[j + 2] = v;
              data[j + 3] = 255;
            }
          } else {
            for (let j = 0; j < data.length; j += 4) {
              data[j] = lutFull[data[j]];
              data[j + 1] = lutFull[data[j + 1]];
              data[j + 2] = lutFull[data[j + 2]];
              data[j + 3] = 255;
            }
          }
        } else {
          maskTmp = document.createElement('canvas');
          maskTmp.width = srcW;
          maskTmp.height = srcH;
          const maskCtx = maskTmp.getContext('2d', { willReadFrequently: true });
          if (!maskCtx) {
            throw new Error('マスク書き出し用キャンバスの初期化に失敗しました。');
          }
          maskCtx.imageSmoothingEnabled = true;
          maskCtx.imageSmoothingQuality = 'high';
          maskCtx.drawImage(params.maskCanvas, 0, 0, srcW, srcH);
          const maskData = maskCtx.getImageData(0, 0, srcW, srcH).data;
          releaseCanvas(maskTmp);
          maskTmp = null;

          if (params.grayscale) {
            for (let j = 0; j < data.length; j += 4) {
              const y = Math.round(LUMA_R * data[j] + LUMA_G * data[j + 1] + LUMA_B * data[j + 2]);
              const m = maskData[j];
              const v =
                m === 255
                  ? lutFull[y]
                  : m === 0
                  ? lutBase[y]
                  : ((lutBase[y] * (255 - m) + lutFull[y] * m + 127) / 255) | 0;
              data[j] = v;
              data[j + 1] = v;
              data[j + 2] = v;
              data[j + 3] = 255;
            }
          } else {
            for (let j = 0; j < data.length; j += 4) {
              const m = maskData[j];
              if (m === 255) {
                data[j] = lutFull[data[j]];
                data[j + 1] = lutFull[data[j + 1]];
                data[j + 2] = lutFull[data[j + 2]];
              } else if (m === 0) {
                data[j] = lutBase[data[j]];
                data[j + 1] = lutBase[data[j + 1]];
                data[j + 2] = lutBase[data[j + 2]];
              } else {
                const invM = 255 - m;
                data[j] = ((lutBase[data[j]] * invM + lutFull[data[j]] * m + 127) / 255) | 0;
                data[j + 1] = ((lutBase[data[j + 1]] * invM + lutFull[data[j + 1]] * m + 127) / 255) | 0;
                data[j + 2] = ((lutBase[data[j + 2]] * invM + lutFull[data[j + 2]] * m + 127) / 255) | 0;
              }
              data[j + 3] = 255;
            }
          }
        }

        srcCtx.putImageData(imageData, 0, 0);
        if (onProgress) onProgress(1);
      } else {
        // 傾き補正あり：Catmull-Rom Bicubic で回転＋自動トリミング（拡大禁止）→ LUT & マスク適用
        const geom = computeTiltCropGeometry(srcW, srcH, tiltAngle, tiltCropMode);
        const outW = geom.outW;
        const outH = geom.outH;
        const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

        // 元キャンバスはピクセル取得後に解放
        releaseCanvas(srcCanvas);

        // 回転・切り抜き済みマスクを準備（部分消し込み ON 時）
        let maskData = null;
        if (useSplitMask) {
          maskTmp = document.createElement('canvas');
          maskTmp.width = outW;
          maskTmp.height = outH;
          const maskCtx = maskTmp.getContext('2d', { willReadFrequently: true });
          if (!maskCtx) {
            throw new Error('回転マスク用キャンバスの初期化に失敗しました。');
          }
          maskCtx.fillStyle = '#ffffff';
          maskCtx.fillRect(0, 0, outW, outH);
          maskCtx.imageSmoothingEnabled = true;
          maskCtx.imageSmoothingQuality = 'high';
          maskCtx.save();
          maskCtx.translate(outW * 0.5, outH * 0.5);
          maskCtx.rotate(geom.angleRad);
          maskCtx.drawImage(params.maskCanvas, -srcW * 0.5, -srcH * 0.5, srcW, srcH);
          maskCtx.restore();
          maskData = maskCtx.getImageData(0, 0, outW, outH).data;
          releaseCanvas(maskTmp);
          maskTmp = null;
        }

        outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) {
          throw new Error('出力用キャンバスの初期化に失敗しました。');
        }
        const outImageData = outCtx.createImageData(outW, outH);
        const outData = outImageData.data;

        if (params.grayscale) {
          // Rec.709 輝度へ変換してから 1チャンネル Bicubic 回転（高速＆白紙丸め込み前にクリーン処理）
          const srcGray = new Uint8Array(srcW * srcH);
          for (let i = 0, j = 0; i < srcGray.length; i++, j += 4) {
            srcGray[i] = Math.round(LUMA_R * srcData[j] + LUMA_G * srcData[j + 1] + LUMA_B * srcData[j + 2]);
          }

          const rotGray = await resampleRotatedBicubicGray(
            srcGray,
            srcW,
            srcH,
            outW,
            outH,
            geom.angleRad,
            onProgress ? (p) => onProgress(p * 0.9) : null
          );

          if (!maskData) {
            for (let i = 0, j = 0; i < rotGray.length; i++, j += 4) {
              const v = lutFull[rotGray[i]];
              outData[j] = v;
              outData[j + 1] = v;
              outData[j + 2] = v;
              outData[j + 3] = 255;
            }
          } else {
            for (let i = 0, j = 0; i < rotGray.length; i++, j += 4) {
              const y = rotGray[i];
              const m = maskData[j];
              const v =
                m === 255
                  ? lutFull[y]
                  : m === 0
                  ? lutBase[y]
                  : ((lutBase[y] * (255 - m) + lutFull[y] * m + 127) / 255) | 0;
              outData[j] = v;
              outData[j + 1] = v;
              outData[j + 2] = v;
              outData[j + 3] = 255;
            }
          }
        } else {
          const rotRGBA = await resampleRotatedBicubicRGB(
            srcData,
            srcW,
            srcH,
            outW,
            outH,
            geom.angleRad,
            onProgress ? (p) => onProgress(p * 0.9) : null
          );

          if (!maskData) {
            for (let j = 0; j < rotRGBA.length; j += 4) {
              outData[j] = lutFull[rotRGBA[j]];
              outData[j + 1] = lutFull[rotRGBA[j + 1]];
              outData[j + 2] = lutFull[rotRGBA[j + 2]];
              outData[j + 3] = 255;
            }
          } else {
            for (let j = 0; j < rotRGBA.length; j += 4) {
              const m = maskData[j];
              const r = rotRGBA[j];
              const g = rotRGBA[j + 1];
              const b = rotRGBA[j + 2];
              if (m === 255) {
                outData[j] = lutFull[r];
                outData[j + 1] = lutFull[g];
                outData[j + 2] = lutFull[b];
              } else if (m === 0) {
                outData[j] = lutBase[r];
                outData[j + 1] = lutBase[g];
                outData[j + 2] = lutBase[b];
              } else {
                const invM = 255 - m;
                outData[j] = ((lutBase[r] * invM + lutFull[r] * m + 127) / 255) | 0;
                outData[j + 1] = ((lutBase[g] * invM + lutFull[g] * m + 127) / 255) | 0;
                outData[j + 2] = ((lutBase[b] * invM + lutFull[b] * m + 127) / 255) | 0;
              }
              outData[j + 3] = 255;
            }
          }
        }

        outCtx.putImageData(outImageData, 0, 0);
        if (onProgress) onProgress(1);
      }

      return await new Promise((resolve, reject) => {
        const quality = params.mimeType === 'image/jpeg' ? clamp(params.jpegQuality, 0.5, 1.0) : undefined;
        outCanvas.toBlob(
          (blob) => {
            releaseCanvas(outCanvas);
            outCanvas = null;
            if (blob) {
              resolve(blob);
            } else {
              reject(new Error('画像の書き出しに失敗しました。'));
            }
          },
          params.mimeType,
          quality
        );
      });
    } catch (err) {
      releaseCanvas(maskTmp);
      releaseCanvas(outCanvas);
      releaseCanvas(srcCanvas);
      throw err;
    }
  }

  /**
   * 組み込みのサンプル写真データ（js/sample-data.js）から File オブジェクトを生成する
   * @returns {Promise<File>}
   */
  function generateSamplePhotoFile() {
    const sample = global.MonokuroSampleData;
    if (!sample || !sample.base64) {
      return Promise.reject(new Error('サンプル画像データが見つかりませんでした。'));
    }

    try {
      const binary = global.atob(sample.base64);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const mimeType = sample.mimeType || 'image/webp';
      const filename = sample.filename || 'sample_photo.webp';
      const file = new File([bytes], filename, { type: mimeType });
      return Promise.resolve(file);
    } catch (err) {
      return Promise.reject(new Error('サンプル画像の読み込みに失敗しました。'));
    }
  }

  global.MonokuroProcessor = {
    clamp,
    rgbToLuminance,
    buildLUT,
    computeSplitStrengths,
    computeTiltCropGeometry,
    computeMaxSafeTiltAngle,
    buildTiltCropMask,
    analyzeImagePixels,
    analyzeBlackCrush,
    computeAutoCorrection,
    applyLUTToBuffers,
    renderFullResolutionBlob,
    generateSamplePhotoFile,
    AUTO_EXCLUDE_THRESHOLD,
    AUTO_P_MIN,
    AUTO_P_MAX,
  };
})(window);
