import { describe, it, expect, vi, beforeEach } from 'vitest';
import { softaggConfig, hostAllowed, softaggFrameSources } from '../server/softagg/config.js';
import { softPost, loadGames, demoLaunchUrl, realLaunchUrl, demoPlayer, SoftaggError, _resetCache } from '../server/softagg/client.js';

const env = (o = {}) => ({ SOFTAGG_ENABLED: '1', SOFTAGG_API_LOGIN: 'login', SOFTAGG_API_PASSWORD: 'pw', SOFTAGG_SALT_KEY: 'salt', ...o });
const reply = (obj) => vi.fn(async () => ({ status: 200, text: async () => JSON.stringify(obj) }));

beforeEach(() => _resetCache());

describe('SoftAggregator configuration', () => {
  it('is off and lists what is missing when nothing is set', () => {
    const c = softaggConfig({});
    expect(c.ready).toBe(false);
    expect(c.missing).toEqual(expect.arrayContaining(['SOFTAGG_ENABLED=1', 'SOFTAGG_API_LOGIN', 'SOFTAGG_API_PASSWORD', 'SOFTAGG_SALT_KEY']));
    expect(softaggFrameSources(c)).toEqual([]);
  });
  it('is ready with the three secrets and refuses a plain http address', () => {
    expect(softaggConfig(env()).ready).toBe(true);
    expect(softaggConfig(env({ SOFTAGG_API_URL: 'http://x.example' })).ready).toBe(false);
  });
  it('also reads the plain names from the provider welcome message', () => {
    const c = softaggConfig({ SOFTAGG_ENABLED: '1', API_LOGIN: 'l', API_PASSWORD: 'p', SALT_KEY: 's', API_BASE_URL: 'https://api.softaggregator.com/api/v1' });
    expect(c).toMatchObject({ ready: true, login: 'l', password: 'p', salt: 's' });
    expect(softaggConfig({ SOFTAGG_ENABLED: '1', SOFTAGG_API_LOGIN: 'x', API_LOGIN: 'l', API_PASSWORD: 'p', SALT_KEY: 's' }).login).toBe('x');
  });
  it('frame hosts: exact, wildcard suffix and any', () => {
    const c = softaggConfig(env({ SOFTAGG_GAME_HOSTS: 'a.example.com,.cdn.example.net' }));
    expect(hostAllowed(c, 'a.example.com')).toBe(true);
    expect(hostAllowed(c, 'x.cdn.example.net')).toBe(true);
    expect(hostAllowed(c, 'evil.com')).toBe(false);
    expect(softaggFrameSources(c)).toEqual(['https://a.example.com', 'https://*.cdn.example.net']);
    const any = softaggConfig(env({ SOFTAGG_GAME_HOSTS: '*' }));
    expect(hostAllowed(any, 'whatever.io')).toBe(true);
    expect(softaggFrameSources(any)).toEqual(['https:']);
  });
});

describe('SoftAggregator client', () => {
  it('sends the login, password and method in one JSON POST and never follows redirects', async () => {
    const f = reply({ error: 0, response: [] });
    await softPost('getGameList', {}, { cfg: softaggConfig(env()), fetchImpl: f });
    const [, init] = f.mock.calls[0];
    expect(init.method).toBe('POST'); expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body)).toEqual({ api_login: 'login', api_password: 'pw', method: 'getGameList' });
  });
  it('refuses to call when not configured', async () => {
    await expect(softPost('getGameList', {}, { cfg: softaggConfig({}), fetchImpl: reply({}) })).rejects.toMatchObject({ kind: 'CONFIG' });
  });
  it('turns an error code, a non-JSON answer and a network failure into typed errors', async () => {
    const cfg = softaggConfig(env());
    await expect(softPost('x', {}, { cfg, fetchImpl: reply({ error: 1, message: 'bad' }) })).rejects.toMatchObject({ kind: 'BUSINESS', message: 'bad' });
    await expect(softPost('x', {}, { cfg, fetchImpl: vi.fn(async () => ({ status: 502, text: async () => '<html>' })) })).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
    await expect(softPost('x', {}, { cfg, fetchImpl: vi.fn(async () => { throw new Error('down'); }) })).rejects.toMatchObject({ kind: 'TRANSPORT' });
  });
  it('catalogue: keeps rows with an id_hash, only https images, and is cached', async () => {
    const cfg = softaggConfig(env());
    const f = reply({ error: 0, response: [
      { id_hash: 'h1', name: 'Book', provider: 'pp', provider_name: 'Pragmatic', game_type: 'slots', category: 'video-slots', image: 'https://i.example/1.png', play_for_fun_supported: 1 },
      { name: 'no hash' },
      { id_hash: 'h2', name: 'Live', provider: 'ev', image: 'http://i.example/2.png', play_for_fun_supported: 0 },
    ] });
    const g = await loadGames({ cfg, fetchImpl: f }, 1000);
    expect(g.map((x) => x.hash)).toEqual(['h1', 'h2']);
    expect(g[0]).toMatchObject({ providerName: 'Pragmatic', image: 'https://i.example/1.png', demo: true });
    expect(g[1]).toMatchObject({ image: null, demo: false });
    await loadGames({ cfg, fetchImpl: f }, 1000 + 5 * 60 * 1000);
    expect(f).toHaveBeenCalledTimes(1);
    await loadGames({ cfg, fetchImpl: f }, 1000 + 11 * 60 * 1000);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('demo launch uses getGameDemo with a derived player and accepts only an https address', async () => {
    const cfg = softaggConfig(env());
    const f = reply({ error: 0, response: 'https://play.example.com/g?x=1' });
    expect(await demoLaunchUrl({ userId: 'u1', hash: 'h1', device: 'mobile' }, { cfg, fetchImpl: f })).toBe('https://play.example.com/g?x=1');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({ method: 'getGameDemo', gameid: 'h1', device: 'mobile', user_username: 'demo_u1' });
    expect(body.user_password).toBe(demoPlayer('u1', cfg).user_password);
    expect(body.user_password).not.toContain('salt');
    await expect(demoLaunchUrl({ userId: 'u1', hash: 'h1' }, { cfg, fetchImpl: reply({ error: 0, response: 'javascript:alert(1)' }) })).rejects.toBeInstanceOf(SoftaggError);
  });
});

describe('real launch (our credit)', () => {
  const cfgW = (o = {}) => softaggConfig(env({ SOFTAGG_WALLET: '1', ...o }));
  it('is refused while the wallet is off, and without email/phone settings', async () => {
    await expect(realLaunchUrl({ userId: 'u', hash: 'h', currency: 'EUR' }, { cfg: softaggConfig(env()), fetchImpl: reply({}), playerIdFor: async () => 'pid' })).rejects.toMatchObject({ kind: 'CONFIG' });
    await expect(realLaunchUrl({ userId: 'u', hash: 'h', currency: 'EUR' }, { cfg: cfgW(), fetchImpl: reply({}), playerIdFor: async () => 'pid' })).rejects.toMatchObject({ kind: 'CONFIG' });
  });
  it('builds email and phone from the site data as configured, and calls getGame with the wallet player', async () => {
    const f = reply({ error: 0, response: 'https://play.example.com/real' });
    const url = await realLaunchUrl({ userId: 'u9', hash: 'h1', currency: 'ALL' }, { cfg: cfgW({ SOFTAGG_PLAYER_EMAIL_DOMAIN: '365sim.uk', SOFTAGG_PLAYER_PHONE: '+355690000000' }), fetchImpl: f, playerIdFor: async () => 'pid123' });
    expect(url).toBe('https://play.example.com/real');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({ method: 'getGame', user_username: 'pid123', currency: 'ALL', email: 'pid123@365sim.uk', phone: '+355690000000', play_for_fun: 0 });
  });
  it('refuses a currency other than ALL or EUR', async () => {
    await expect(realLaunchUrl({ userId: 'u', hash: 'h', currency: 'USD' }, { cfg: cfgW({ SOFTAGG_TEST_EMAIL: 'a@b.com', SOFTAGG_TEST_PHONE: '+1' }), fetchImpl: reply({}), playerIdFor: async () => 'p' })).rejects.toBeInstanceOf(SoftaggError);
  });
});
