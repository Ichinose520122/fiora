import { promises as fs } from 'fs';
import path from 'path';
import { Context as KoaContext, Next } from 'koa';
import { defaultSiteBranding, SiteBranding } from '@fiora/utils/siteBranding';
import { readSiteBranding } from '../routes/siteBranding';

const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

function escapeHtml(text: string) {
    return text.replace(/[&<>"']/g, (character) => entities[character]);
}

export function brandIndex(html: string, branding: SiteBranding) {
    const metadata: Record<string, string> = {
        keywords: `${branding.siteName},${branding.accountLabel},聊天室`,
        description: branding.description,
        'apple-mobile-web-app-title': branding.shortName,
    };
    return html
        .replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(branding.siteName)}</title>`)
        .replace(/<meta\b[^>]*\bname=["']?(keywords|description|apple-mobile-web-app-title)["']?(?=\s|\/?>)[^>]*>/gi,
            (_tag, name: string) => `<meta name="${name}" content="${escapeHtml(metadata[name.toLowerCase()])}">`);
}

export function brandManifest(manifest: object, branding: SiteBranding) {
    return {
        ...manifest,
        name: branding.siteName,
        short_name: branding.shortName,
        description: branding.description,
    };
}

export default function siteBrandingPages(publicRoot: string) {
    return async (ctx: KoaContext, next: Next) => {
        if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return next();

        let file: string;
        if (ctx.path === '/manifest.json') file = 'manifest.json';
        else if (ctx.path === '/PrivacyPolicy.html') file = 'PrivacyPolicy.html';
        else if (ctx.path === '/index.html' || /\/invite\/group\/[\w\d]+/.test(ctx.path) || !ctx.path.includes('.')) file = 'index.html';
        else return next();

        let source: string;
        try {
            source = await fs.readFile(path.join(publicRoot, file), 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return next();
            throw error;
        }

        const { branding } = await readSiteBranding();
        ctx.set('Cache-Control', 'no-cache');
        if (file === 'manifest.json') {
            ctx.body = brandManifest(JSON.parse(source), branding);
            ctx.type = 'application/manifest+json';
        } else {
            ctx.type = 'html';
            ctx.body = file === 'index.html' ? brandIndex(source, branding)
                : source.split(defaultSiteBranding.siteName).join(escapeHtml(branding.siteName));
        }
        return undefined;
    };
}
