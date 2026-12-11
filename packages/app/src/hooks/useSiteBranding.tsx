import React, { createContext, useContext, useEffect, useState } from 'react';
import { defaultSiteBranding, followSiteBranding } from '../../../utils/siteBranding';
import socket from '../socket';

const SiteBrandingContext = createContext(defaultSiteBranding);

export function SiteBrandingProvider({ children }: { children: React.ReactNode }) {
    const [branding, setBranding] = useState(defaultSiteBranding);
    useEffect(() => followSiteBranding(socket, (snapshot) => setBranding(snapshot.branding)), []);
    return <SiteBrandingContext.Provider value={branding}>{children}</SiteBrandingContext.Provider>;
}

export default function useSiteBranding() {
    return useContext(SiteBrandingContext);
}
