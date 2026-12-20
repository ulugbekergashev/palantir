/** Topshiriq (OrderSpec) egasi tilida: panel kartochkasi, qoida qoralamasi (server/orders/drafts.ts) va Telegram bir xil yozadi */
import type { Camera, OrderSpec } from '../types';

const DAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
export const KIND_LABEL: Record<OrderSpec['kind'], string> = { standing: 'Doimiy qoida', schedule: 'Jadval', watch: 'Kamera qoidasi', look: "AI ko'zi" };

const days = (d: number[]) => (d.length ? d.map(x => DAYS[x - 1]).join(', ') : 'har kuni');
const hours = (from: string | null, to: string | null) => (from && to ? `${from}–${to}` : 'har doim');
const LAST_DAY = 31;
/** Hamma oyda bor oxirgi kun: undan kattasi qisqa oyda oxirgi kunga tushadi */
const SAFE_DAY = 28;
const monthly = (d: number) => (d === LAST_DAY ? 'har oyning oxirgi kuni' : `har oyning ${d}-kuni${d > SAFE_DAY ? ' (qisqa oyda oxirgi kuni)' : ''}`);

/** Tuzilmaning qisqa tafsiloti: qayerda, qachon, qancha */
export function specDetails(spec: OrderSpec, cams: Camera[]): string {
  const cam = 'cameraId' in spec ? cams.find(c => c.id === spec.cameraId) : null;
  // Kamera o'chirilgan bo'lsa — «hamma kamera» deb adashtirmaslik uchun aniq aytiladi
  const where = 'cameraId' in spec ? (cam ? cam.name : spec.cameraId ? "o'chirilgan kamera" : 'hamma kamera') : '';
  if (spec.kind === 'schedule') return [spec.at, spec.monthDay ? monthly(spec.monthDay) : days(spec.days), ...(spec.quiet ? ["faqat gap bo'lsa yozadi"] : [])].join(' · ');
  if (spec.kind === 'watch') {
    const zone = cam?.zones.find(z => z.id === spec.zoneId);
    return [zone ? `${where} · ${zone.name}` : where, hours(spec.from, spec.to), spec.minutes ? `${spec.minutes} daqiqa davom etsa` : 'darhol'].join(' · ');
  }
  if (spec.kind === 'look') return [where, spec.at ? `${spec.at} · ${days(spec.days)}` : `har ${spec.everyMin} daqiqada · ${hours(spec.from, spec.to)}`, 'kadr AI\'ga yuboriladi'].join(' · ');
  return 'har ishida amal qiladi';
}
