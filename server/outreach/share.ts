/**
 * «Egasisiz yopilgan ishlar» — mijozlarga ketgan ishlarning qanchasi odam tugmasisiz bo'lgani. Haqiqiy yozuvlardan, AI'siz:
 *   javoblar — AI o'zi yuborgani (tasdiq yozuvi yo'q) va odam tasdiqlagani (reply_outcomes: clean);
 *   qayta yozish — Palantir o'zi yuborgani va tugma bilan ketgani (outbound: decided_by);
 *   odam o'zi yozgan suhbatlar — mijoz va kun bo'yicha bittadan (ketma-ket besh xabar — bitta ish).
 * Telefon qo'ng'iroqlari bu hisobda yo'q.
 */
import type { OwnShare } from '../../src/lib/outreach';
import { sql } from '../db';
// reply_outcomes jadvali shu modul yuklanganda yaratiladi
import '../inbox/autonomy';
import { DAY_MS } from './logic';

const DAYS = 7;

export function ownShare(bizId: string, now = new Date()): OwnShare {
  const from = new Date(now.getTime() - DAYS * DAY_MS).toISOString();
  const count = (q: string) => sql.one(q, r => Number(r.n), bizId, from) ?? 0;
  const byItself = count(`SELECT COUNT(*) AS n FROM replies r WHERE r.business_id = ? AND r.created_at >= ? AND r.status = 'sent'
    AND NOT EXISTS (SELECT 1 FROM reply_outcomes o WHERE o.business_id = r.business_id AND o.reply_id = r.id)`);
  const approved = count("SELECT COUNT(*) AS n FROM reply_outcomes WHERE business_id = ? AND at >= ? AND outcome = 'clean'");
  const followOwn = count("SELECT COUNT(*) AS n FROM outbound WHERE business_id = ? AND COALESCE(decided_at, created_at) >= ? AND status = 'sent' AND sent_count > 0 AND decided_by = 'palantir'");
  const followHuman = count("SELECT COUNT(*) AS n FROM outbound WHERE business_id = ? AND COALESCE(decided_at, created_at) >= ? AND status = 'sent' AND sent_count > 0 AND COALESCE(decided_by, 'owner') != 'palantir'");
  const wrote = count("SELECT COUNT(DISTINCT lead_id || substr(created_at, 1, 10)) AS n FROM inbox WHERE business_id = ? AND created_at >= ? AND direction = 'out' AND author = 'owner'");
  const parts = [
    { label: 'Mijozga javob', own: byItself, human: approved + wrote },
    { label: 'Qayta yozish', own: followOwn, human: followHuman },
  ];
  const own = byItself + followOwn, human = approved + wrote + followHuman;
  // Odam aralashgan ish bor ekan, «100%» deyilmaydi (99,6 yaxlitlanmasin)
  return { days: DAYS, own, human, percent: own + human ? Math.floor((own / (own + human)) * 100) : null, parts };
}
