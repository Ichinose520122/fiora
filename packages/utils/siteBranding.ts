export const siteBrandingFields = [
    { key: 'siteName', label: '站点全称', maxLength: 48 },
    { key: 'shortName', label: '站点简称', maxLength: 24 },
    { key: 'description', label: '站点简介', maxLength: 160 },
    { key: 'memberLabel', label: '成员称呼', maxLength: 16 },
    { key: 'accountLabel', label: '登录账号称呼', maxLength: 24 },
    { key: 'passwordLabel', label: '登录密码称呼', maxLength: 16 },
] as const;

export type SiteBranding = Record<typeof siteBrandingFields[number]['key'], string>;

export const defaultSiteBranding: SiteBranding = {
    siteName: '林檎的小洛克休息室',
    shortName: '小洛克休息室',
    description: '一个为朋友们准备的温馨聊天空间',
    memberLabel: '小洛克',
    accountLabel: '洛克王国 ID',
    passwordLabel: '学号',
};

export interface SiteBrandingSnapshot {
    branding: SiteBranding;
    revision: number;
}

export function parseSiteBranding(value: unknown): SiteBranding | null {
    if (!value || typeof value !== 'object') return null;
    const input = value as Partial<SiteBranding>;
    const branding = { ...defaultSiteBranding };
    for (const { key, maxLength } of siteBrandingFields) {
        const field = input[key];
        if (typeof field !== 'string') return null;
        const text = field.trim();
        if (!text || text.length > maxLength || /[\x00-\x1f\x7f\u2028\u2029]/.test(text)) return null;
        branding[key] = text;
    }
    return branding;
}

interface BrandingSocket {
    connected: boolean;
    on(event: string, listener: (value?: unknown) => void): unknown;
    off(event: string, listener: (value?: unknown) => void): unknown;
    emit(event: string, data: object, callback: (value: unknown) => void): unknown;
}

export function followSiteBranding(socket: BrandingSocket, update: (snapshot: SiteBrandingSnapshot) => void) {
    let latestRevision = -1;
    let closed = false;
    function receive(value?: unknown) {
        if (closed || !value || typeof value !== 'object') return;
        const { revision, branding } = value as Partial<SiteBrandingSnapshot>;
        if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= latestRevision) return;
        const parsed = parseSiteBranding(branding);
        if (!parsed) return;
        latestRevision = revision;
        update({ revision, branding: parsed });
    }
    const refresh = () => { socket.emit('getSiteBranding', {}, receive); };
    socket.on('connect', refresh);
    socket.on('siteBrandingChanged', receive);
    if (socket.connected) refresh();
    return () => {
        closed = true;
        socket.off('connect', refresh);
        socket.off('siteBrandingChanged', receive);
    };
}
