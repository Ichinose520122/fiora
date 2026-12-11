/** @jest-environment node */
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import SiteBranding from '@fiora/database/mongoose/models/siteBranding';
import { defaultSiteBranding, followSiteBranding, parseSiteBranding } from '@fiora/utils/siteBranding';
import isAdmin from '../src/middlewares/isAdmin';
import isLogin from '../src/middlewares/isLogin';
import siteBrandingRoutes, { readSiteBranding } from '../src/routes/siteBranding';
import siteBrandingPages from '../src/utils/siteBrandingPages';

jest.mock('@fiora/database/mongoose/models/siteBranding', () => ({
    __esModule: true,
    default: { findById: jest.fn(), findOneAndUpdate: jest.fn() },
}));
jest.mock('@fiora/config/server', () => ({ __esModule: true, default: { administrator: [] } }));
jest.mock('../src/utils/socketSession', () => ({ validateSocketSession: jest.fn() }));

const lookup = SiteBranding.findById as jest.Mock;
const save = SiteBranding.findOneAndUpdate as jest.Mock;
const custom = { ...defaultSiteBranding, shortName: '森林小站', accountLabel: '会员编号', passwordLabel: '密码' };

beforeEach(() => {
    jest.resetAllMocks();
    lookup.mockReturnValue({ lean: async () => null });
});

test('returns the original theme before customization and validates the complete set of labels', async () => {
    expect(await readSiteBranding()).toEqual({ branding: defaultSiteBranding, revision: 0 });
    expect(parseSiteBranding({ ...custom, accountLabel: '  会员编号  ', ignored: 'internal' })).toEqual(custom);
    expect(parseSiteBranding({ ...custom, shortName: '太'.repeat(25) })).toBeNull();
    expect(parseSiteBranding({ ...custom, memberLabel: '\n\t' })).toBeNull();
    expect(parseSiteBranding({ ...custom, passwordLabel: '第一行\n第二行' })).toBeNull();
});

test('allows a visitor to read branding and requires admin permission to update it', async () => {
    const visitor = { data: {} } as any;
    const member = { data: { user: 'regular-user', isAdmin: false } } as any;
    const admin = { data: { user: 'admin-user', isAdmin: true } } as any;
    const ack = jest.fn();
    const next = jest.fn();
    await isLogin(visitor)(['getSiteBranding', {}, ack], next);
    expect(next).toHaveBeenCalledTimes(1);
    await isAdmin(visitor)(['getSiteBranding', {}, ack], next);
    expect(next).toHaveBeenCalledTimes(2);
    await isAdmin(member)(['setSiteBranding', {}, ack], next);
    expect(ack).toHaveBeenCalledWith('你不是管理员');
    expect(next).toHaveBeenCalledTimes(2);
    await isAdmin(admin)(['setSiteBranding', {}, ack], next);
    expect(next).toHaveBeenCalledTimes(3);
});

test('persists one complete revision and broadcasts only successful saves', async () => {
    const emit = jest.fn();
    const routes = siteBrandingRoutes({ emit } as any);
    const stored = { branding: custom, revision: 1 };
    save.mockReturnValueOnce({ lean: async () => stored });
    expect(await routes.setSiteBranding({ data: { branding: custom, revision: 0 } } as any)).toEqual(stored);
    expect(save).toHaveBeenCalledWith({ _id: 'site', revision: 0 }, { $set: { branding: custom }, $inc: { revision: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: false });
    expect(emit).toHaveBeenCalledWith('siteBrandingChanged', stored);
    lookup.mockReturnValueOnce({ lean: async () => stored });
    expect(await routes.getSiteBranding()).toEqual(stored);

    save.mockReturnValueOnce({ lean: async () => null });
    await expect(routes.setSiteBranding({ data: { branding: custom, revision: 1 } } as any)).rejects.toThrow('站点文案已更新');
    save.mockReturnValueOnce({ lean: async () => { throw { code: 11000 }; } });
    await expect(routes.setSiteBranding({ data: { branding: custom, revision: 0 } } as any)).rejects.toThrow('站点文案已更新');
    expect(emit).toHaveBeenCalledTimes(1);
});

test('public pages use live branding while retaining manifest assets and safely escaping HTML', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fiora-branding-'));
    try {
        const stored = { revision: 1, branding: { ...custom, siteName: '<茶馆> & "朋友"', description: '只显示 <文字> 等符号' } };
        lookup.mockReturnValue({ lean: async () => stored });
        const assets = { start_url: '/', icons: [{ src: '/favicon-192.png' }] };
        const index = '<title>旧名称</title><meta name=description content="旧简介"><meta name=apple-mobile-web-app-title content=旧称><meta name=keywords content=旧标签>';
        await fs.writeFile(path.join(directory, 'index.html'), index);
        await fs.writeFile(path.join(directory, 'PrivacyPolicy.html'), `<title>${defaultSiteBranding.siteName}隐私政策</title>`);
        await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(assets));
        const middleware = siteBrandingPages(directory);
        const next = jest.fn();
        const invite = { method: 'GET', path: '/invite/group/sample', set: jest.fn() } as any;
        await middleware(invite, next);
        expect(invite.body).toContain('<title>&lt;茶馆&gt; &amp; &quot;朋友&quot;</title>');
        expect(invite.body).toContain('content="只显示 &lt;文字&gt; 等符号"');
        expect(invite.body).toContain('content="森林小站"');
        expect(invite.set).toHaveBeenCalledWith('Cache-Control', 'no-cache');

        const manifest = { method: 'GET', path: '/manifest.json', set: jest.fn() } as any;
        await middleware(manifest, next);
        expect(manifest.type).toBe('application/manifest+json');
        expect(manifest.body).toEqual({ ...assets, name: stored.branding.siteName, short_name: custom.shortName, description: stored.branding.description });

        const policy = { method: 'GET', path: '/PrivacyPolicy.html', set: jest.fn() } as any;
        await middleware(policy, next);
        expect(policy.body).toContain('&lt;茶馆&gt; &amp; &quot;朋友&quot;隐私政策');
        expect(next).not.toHaveBeenCalled();
        await middleware({ method: 'GET', path: '/Avatar/example.png' } as any, next);
        expect(next).toHaveBeenCalledTimes(1);
    } finally {
        await Promise.all(['index.html', 'PrivacyPolicy.html', 'manifest.json'].map(async (file) => {
            await fs.unlink(path.join(directory, file)).catch(() => {});
        }));
        await fs.rmdir(directory);
    }
});

test('a stale response cannot replace live branding after reconnect', () => {
    const listeners: Record<string, (value?: unknown) => void> = {};
    const emit = jest.fn();
    const socket = {
        connected: true,
        emit,
        on: (event: string, listener: (value?: unknown) => void) => { listeners[event] = listener; },
        off: (event: string) => { delete listeners[event]; },
    };
    const update = jest.fn();
    const stop = followSiteBranding(socket, update);
    const ack = emit.mock.calls[0][2];
    listeners.siteBrandingChanged({ revision: 2, branding: custom });
    ack({ revision: 1, branding: defaultSiteBranding });
    listeners.connect();
    emit.mock.calls[1][2]({ revision: 3, branding: defaultSiteBranding });
    stop();
    ack({ revision: 4, branding: custom });
    expect(update.mock.calls.map(([snapshot]) => snapshot.revision)).toEqual([2, 3]);
    expect(listeners).toEqual({});
});
