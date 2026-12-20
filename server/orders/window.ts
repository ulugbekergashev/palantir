/** Vaqt oralig'i (sof): from–to (kechasi ham bo'ladi: 21:00–07:00). Oraliq berilmagan — har doim */
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export function inWindow(from: string | null, to: string | null, at: Date): boolean {
  if (!from || !to) return true;
  const m = at.getHours() * 60 + at.getMinutes(), a = toMin(from), b = toMin(to);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
