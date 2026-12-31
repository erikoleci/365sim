// How a club is WRITTEN on the site, when the provider's spelling is not the one the owner wants. Keys are compared without case,
// accents, punctuation or "&" / "and" (see normKey); add a line here to rename a club everywhere the importer writes its name.
const DISPLAY = {
  'Brighton': ['Brighton Hove Albion', 'Brighton & Hove Albion', 'Brighton and Hove Albion', 'Brighton Hove'],
};
const normKey = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
const BY_KEY = new Map();
for (const [shown, variants] of Object.entries(DISPLAY)) for (const v of [shown, ...variants]) BY_KEY.set(normKey(v), shown);
export const displayTeam = (name) => BY_KEY.get(normKey(name)) ?? name;
