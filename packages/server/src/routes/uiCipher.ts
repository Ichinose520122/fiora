import assert from 'assert';
import { Server } from 'socket.io';
import { Redis } from '@fiora/database/redis/initRedis';

const key = 'UiCipherEnabled';

export default function uiCipherRoutes(io: Server) {
    return {
        async getUiCipher() {
            return { enabled: (await Redis.get(key)) === 'true' };
        },
        async setUiCipher(ctx: Context<{ enabled: boolean }>) {
            assert(typeof ctx.data?.enabled === 'boolean', '无效的 UI 加密设置');
            const { enabled } = ctx.data;
            await Redis.set(key, String(enabled));
            io.emit('uiCipherChanged', { enabled });
            return { enabled };
        },
    };
}
