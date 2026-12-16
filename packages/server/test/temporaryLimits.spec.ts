/** @jest-environment node */
import { Redis } from '@fiora/database/redis/initRedis';
import config from '@fiora/config/server';
import { uploadFile } from '../src/routes/system';
import frequency from '../src/middlewares/frequency';
import { MB } from '@fiora/utils/const';

jest.mock('@fiora/database/redis/initRedis', () => ({
    Redis: { consume: jest.fn(), Minute: 60, Day: 86400 },
}));
jest.mock('@fiora/utils/logger', () => ({ error: jest.fn() }));
const id = '111111111111111111111111';
const ctx: any = {
    socket: { user: id, temporaryGroup: 'pending' },
    data: { fileName: 'ImageMessage/' + id + '_123.png' },
};

beforeEach(() => {
    jest.resetAllMocks();
    config.temporaryFileMB = 5;
    config.temporaryDailyMB = 50;
});

it('checks decoded bytes and account ownership before charging quota', async () => {
    for (const data of [
        { ...ctx.data, file: Buffer.alloc(5 * MB + 1) },
        {
            ...ctx.data,
            file: Buffer.alloc(1),
            fileName: 'ImageMessage/' + '2'.repeat(24) + '_123.png',
        },
    ]) {
        expect(await uploadFile({ ...ctx, data })).toContain('上传文件失败');
    }
    expect(Redis.consume).not.toHaveBeenCalled();
    (Redis.consume as jest.Mock).mockResolvedValue(false);
    expect(
        await uploadFile({
            ...ctx,
            data: { ...ctx.data, file: 'YWI=', isBase64: true },
        }),
    ).toContain('额度已用完');
    expect(Redis.consume).toHaveBeenCalledWith(
        'TemporaryUpload-' + id,
        50 * MB,
        86400,
        2,
    );
});

it('shares the pending message quota across devices and fails closed', async () => {
    const next = jest.fn(),
        cb = jest.fn();
    (Redis.consume as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error());
    for (const socketId of ['a', 'b', 'c']) {
        const limit = frequency({
            id: socketId,
            data: ctx.socket,
            once: (_: string, fn: () => void) => fn(),
        } as any);
        await limit(['sendMessage', {}, cb], next);
    }
    expect(Redis.consume).toHaveBeenCalledWith(
        'TemporaryMessages-' + id,
        config.temporaryMessageLimit,
        60,
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledTimes(2);
});
