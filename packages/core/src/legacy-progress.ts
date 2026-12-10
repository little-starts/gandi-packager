import type {AudioConversionStats} from './types';
import type {CostumeConversionStats} from './costume-conversion';

/** Old counter names are retained; the independent converter writes PCM WAVE. */
export interface LegacyAudioConversionStats {
  converted: number; convertedPCM: number; convertedOpus: number; convertedADPCM: number; convertedNative: number;
  failed: number; timedOut: number; inputBytes: number; outputBytes: number; reusedDecoded: number;
  scanned: number; skippedShort: number; total: number; skippedReason: 'disabled' | null;
}
export interface LegacyCostumeBakingStats {
  total: number; processed: number; converted: number; skipped: number; failed: number; usages: number; textureBytes: number;
}

export function legacyAudioStats(stats?: AudioConversionStats, total = 0, enabled = true): LegacyAudioConversionStats {
  return {converted: stats?.converted || 0, convertedPCM: stats?.converted || 0,
    convertedOpus: 0, convertedADPCM: 0, convertedNative: 0, failed: 0, timedOut: 0,
    inputBytes: stats?.inputBytes || 0, outputBytes: stats?.outputBytes || 0, reusedDecoded: 0,
    scanned: stats?.converted || 0, skippedShort: 0, total, skippedReason: enabled ? null : 'disabled'};
}
export function legacyCostumeStats(stats?: CostumeConversionStats, total = 0): LegacyCostumeBakingStats {
  const failed = stats?.reasons['conversion-failed'] || 0;
  return {total, processed: (stats?.converted || 0) + (stats?.retained || 0), converted: stats?.converted || 0,
    skipped: (stats?.retained || 0) - failed, failed, usages: stats?.references || 0, textureBytes: stats?.textureBytes || 0};
}
