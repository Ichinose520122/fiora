import React, { createContext, useContext, useEffect, useState } from 'react';
import { defaultSiteBranding, followSiteBranding, SiteBrandingSnapshot } from '@fiora/utils/siteBranding';
import socket from './socket';

const SiteBrandingContext = createContext<SiteBrandingSnapshot | undefined>(undefined);

export function SiteBrandingProvider({ children }: { children: React.ReactNode }) {
    const [snapshot, setSnapshot] = useState<SiteBrandingSnapshot>();
    useEffect(() => followSiteBranding(socket, setSnapshot), []);
    useEffect(() => {
        if (!snapshot) return;
        const { branding } = snapshot;
        document.title = branding.siteName;
        document.querySelector('meta[name="description"]')?.setAttribute('content', branding.description);
        document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', branding.shortName);
        document.querySelector('meta[name="keywords"]')?.setAttribute('content', `${branding.siteName},${branding.accountLabel},聊天室`);
    }, [snapshot]);

    return <SiteBrandingContext.Provider value={snapshot}>{children}</SiteBrandingContext.Provider>;
}

export function useSiteBrandingSnapshot() {
    return useContext(SiteBrandingContext);
}

export function useSiteBranding() {
    return useSiteBrandingSnapshot()?.branding || defaultSiteBranding;
}
