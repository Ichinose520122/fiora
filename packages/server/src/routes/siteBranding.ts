import assert from 'assert';
import { Server } from 'socket.io';
import SiteBranding from '@fiora/database/mongoose/models/siteBranding';
import { defaultSiteBranding, parseSiteBranding, SiteBrandingSnapshot } from '@fiora/utils/siteBranding';

const siteId = 'site';
const staleMessage = '站点文案已更新，请载入最新内容后再保存';

export async function readSiteBranding(): Promise<SiteBrandingSnapshot> {
    const current = await SiteBranding.findById(siteId).lean();
    return {
        branding: parseSiteBranding(current?.branding) || defaultSiteBranding,
        revision: current?.revision ?? 0,
    };
}

export default function siteBrandingRoutes(io: Server) {
    return {
        getSiteBranding: readSiteBranding,
        async setSiteBranding(ctx: Context<SiteBrandingSnapshot>) {
            const revision = ctx.data?.revision;
            const branding = parseSiteBranding(ctx.data?.branding);
            assert(branding, '请填写全部站点文案，并遵守字段长度限制');
            assert(typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0, '站点文案版本无效');

            let saved;
            try {
                saved = await SiteBranding.findOneAndUpdate(
                    { _id: siteId, revision },
                    { $set: { branding }, $inc: { revision: 1 } },
                    { upsert: revision === 0, new: true, setDefaultsOnInsert: false },
                ).lean();
            } catch (error) {
                if ((error as { code?: number }).code === 11000) assert(false, staleMessage);
                throw error;
            }
            assert(saved, staleMessage);
            const snapshot = { branding, revision: saved!.revision };
            io.emit('siteBrandingChanged', snapshot);
            return snapshot;
        },
    };
}
