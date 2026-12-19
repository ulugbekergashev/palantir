/** Ma'lumotlar diski: baza, qo'ng'iroq yozuvlari va zaxira shu yerda — to'lib qolsa baza yozolmaydi va zaxira olinmaydi */
import { statfsSync } from 'node:fs';

/** Papka turgan diskdagi bo'sh joy, MB (o'qib bo'lmasa — null) */
export function freeMb(dir: string): number | null {
  try {
    const s = statfsSync(dir);
    return Math.floor((s.bavail * s.bsize) / 1_048_576);
  } catch {
    return null;
  }
}

export interface DiskState {
  /** Egasiga tushunarli sabab; joy yetarli (yoki o'lchab bo'lmasa) — null */
  problem: string | null;
  /** Xavfli: joy tugashiga oz qoldi — baza yozolmay qolishi mumkin. Monitor buni ikkinchi marta, qattiqroq aytadi */
  severe: boolean;
}

/**
 * Disk holati: minFreeMb dan kam — ogohlantirish, criticalMb dan kam — xavfli. Egasi 13-dekabrda «2007 MB qoldi»ni bir marta oldi,
 * keyin disk nolga tushsa ham boshqa aytilmadi (2026-12-19) — shuning uchun ikki daraja
 */
export function diskState(dir: string, minFreeMb: number, criticalMb: number): DiskState {
  const free = freeMb(dir);
  if (free == null || free >= minFreeMb) return { problem: null, severe: false };
  if (free < criticalMb) {
    return { problem: `bo'sh joy atigi ${free} MB qoldi — tugasa Palantir yangi xabar va qabullarni saqlay olmaydi. Hoziroq keraksiz fayllarni o'chiring`, severe: true };
  }
  return { problem: `bo'sh joy ${free} MB qoldi — keraksiz fayllarni o'chiring yoki zaxira papkasini boshqa diskka ko'chiring (BACKUP_DIR)`, severe: false };
}

/** Joy chegaradan kam bo'lsa — egasiga tushunarli sabab, aks holda null */
export const diskProblem = (dir: string, minFreeMb: number, criticalMb = 0) => diskState(dir, minFreeMb, criticalMb).problem;
