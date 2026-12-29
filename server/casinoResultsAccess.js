import { getCasinoAccess, canOpenCasino } from './casinoAccess.js';
import { getAgAccess } from './extcasino/ag/access.js';
import { getHzuraAccess } from './extcasino/hzura/access.js';

// Whether this role may see the casino figures of one provider: the casino switch AND the provider's own switch.
export async function canSeeResults(role, provider) {
  if (!canOpenCasino(await getCasinoAccess(), role)) return false;
  if (provider === 'ag') return canOpenCasino(await getAgAccess(), role);
  if (provider === 'hzura') return canOpenCasino(await getHzuraAccess(), role);
  return true;
}
