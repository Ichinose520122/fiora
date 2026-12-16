/** @jest-environment node */
import { sendMessage, deleteMessage } from '../src/routes/message';
import Message from '@fiora/database/mongoose/models/message';
import { createOrUpdateHistory } from '@fiora/database/mongoose/models/history';
import { Redis } from '@fiora/database/redis/initRedis';
import getLinkmanAccess from '../src/utils/linkmanAccess';

jest.mock('expo-server-sdk', () => ({ Expo: jest.fn() }));
jest.mock('../src/utils/linkmanAccess', () => jest.fn());
jest.mock('@fiora/database/mongoose/models/user', () => ({
    findOne: async () => ({ toObject: () => ({ _id: 'user' }) }),
}));
jest.mock('@fiora/database/mongoose/models/history', () => ({
    createOrUpdateHistory: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/notification', () => ({
    find: async () => [],
}));
jest.mock('@fiora/database/mongoose/models/message', () => ({
    __esModule: true,
    default: { init: jest.fn(), create: jest.fn(), findOne: jest.fn() },
    handleInviteV2Message: jest.fn(),
}));
jest.mock('@fiora/database/redis/initRedis', () => ({
    Redis: { get: jest.fn() },
}));

const group = '111111111111111111111111';
const ctx: any = {
    socket: { user: 'user', emit: jest.fn(), isAdmin: true },
    data: {
        type: 'text',
        content: '-roll',
        to: group,
        requestId: 'client_sequence_1',
    },
};
let saved: any;

beforeEach(() => {
    jest.resetAllMocks();
    saved = undefined;
    (Redis.get as jest.Mock).mockResolvedValue('false');
    (getLinkmanAccess as jest.Mock).mockResolvedValue({
        group: { _id: group, members: [] },
    });
    (Message.create as jest.Mock).mockImplementation(async (doc) => {
        if (saved && doc.requestKey && doc.requestKey === saved.requestKey)
            throw Object.assign(new Error('duplicate'), { code: 11000 });
        saved = { ...doc, _id: 'id', createTime: new Date(), save: jest.fn() };
        return saved;
    });
    (Message.findOne as jest.Mock).mockImplementation(async () => saved);
});

it('returns the original receipt and rolls the dice only once from the user perspective', async () => {
    const [first, second] = await Promise.all([
        sendMessage(ctx),
        sendMessage(ctx),
    ]);
    expect(first).toEqual(second);
    expect(first.type).toBe('system');
    expect(ctx.socket.emit).toHaveBeenCalledTimes(1);
    expect(createOrUpdateHistory).toHaveBeenCalledTimes(1);
    expect(getLinkmanAccess).toHaveBeenCalledTimes(2);
    expect(Message.init).toHaveBeenCalled();
});

it('rejects a reused key with changed content or malformed id', async () => {
    await sendMessage(ctx);
    await expect(
        sendMessage({ ...ctx, data: { ...ctx.data, content: 'changed' } }),
    ).rejects.toThrow('不同的消息');
    await expect(
        sendMessage({ ...ctx, data: { ...ctx.data, requestId: 'bad' } }),
    ).rejects.toThrow('无效');
    expect(ctx.socket.emit).toHaveBeenCalledTimes(1);
});

it('retains a tombstone and never replays deleted content', async () => {
    await sendMessage(ctx);
    await deleteMessage({ ...ctx, data: { messageId: 'id' } });
    await expect(sendMessage(ctx)).resolves.toMatchObject({
        deleted: true,
        content: '',
    });
    expect(ctx.socket.emit).toHaveBeenCalledTimes(2);
});

it('keeps legacy clients without request ids compatible', async () => {
    const data = { ...ctx.data, requestId: undefined };
    await sendMessage({ ...ctx, data });
    await sendMessage({ ...ctx, data });
    expect(ctx.socket.emit).toHaveBeenCalledTimes(2);
    expect(saved.requestKey).toBeUndefined();
});
