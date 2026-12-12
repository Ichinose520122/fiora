import Message, { ClientCommand } from '@fiora/database/mongoose/models/message';
import { createOrUpdateHistory } from '@fiora/database/mongoose/models/history';
import Socket from '@fiora/database/mongoose/models/socket';
import { sendMessage, deleteMessage } from '../src/routes/message';
import { executeMusicCommand } from '../src/music/commands';
jest.mock('expo-server-sdk', () => ({ Expo: jest.fn() }), { virtual: true });
jest.mock('@fiora/utils/logger', () => ({ __esModule: true, default: { error: jest.fn(), warn: jest.fn() } }));
jest.mock('@fiora/database/mongoose/models/message', () => ({ __esModule: true,
    default: { init: jest.fn().mockResolvedValue(null), create: jest.fn(), find: jest.fn(), findOne: jest.fn(), deleteOne: jest.fn() },
    handleInviteV2Message: jest.fn(), ClientCommand: { create: jest.fn(), findById: jest.fn(), updateOne: jest.fn() } }));
jest.mock('@fiora/database/mongoose/models/user', () => ({ __esModule: true, default: { findOne: async () => ({ toObject: () => ({ _id: 'user', username: 'Alice' }) }) } }));
jest.mock('@fiora/database/mongoose/models/group', () => ({ __esModule: true, default: {} }));
jest.mock('@fiora/database/mongoose/models/history', () => ({ __esModule: true, default: {}, createOrUpdateHistory: jest.fn() }));
jest.mock('@fiora/database/mongoose/models/notification', () => ({ __esModule: true, default: { find: async () => [] } }));
jest.mock('@fiora/database/mongoose/models/socket', () => ({ __esModule: true, default: { find: jest.fn(async () => [{ id: 'chat-socket' }]) } }));
jest.mock('@fiora/database/redis/initRedis', () => ({ Redis: { get: async () => 'false' } }));
jest.mock('../src/utils/linkmanAccess', () => ({ __esModule: true, default: async () => ({ group: null, user: { _id: 'peer' } }) }));
jest.mock('../src/music/commands', () => ({ executeMusicCommand: jest.fn() }));
jest.mock('../src/utils/pixiv', () => ({ preparePixivImages: jest.fn() }));

test('cinema comment is broadcast through Fiora once; retries reuse persisted message', async () => {
    const emit = jest.fn(); const document = { _id: 'saved-id', to: 'room', type: 'text', content: '/watch', createTime: new Date() };
    (Message.create as jest.Mock).mockResolvedValueOnce(document).mockRejectedValueOnce({ code: 11000 });
    (Message.findOne as jest.Mock).mockResolvedValue(document);
    const ctx: any = { data: { to: 'room', type: 'text', content: '/watch' }, socket: { user: 'user', isAdmin: false, emit } };
    const options = { literalText: true, bridgeKey: 'watch:user:room:request' };
    expect((await sendMessage(ctx, options)).type).toBe('text');
    expect(Message.init).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(['chat-socket'], 'message', expect.objectContaining({ _id: 'saved-id', content: '/watch' }));
    const broadcasts = emit.mock.calls.length;
    expect((await sendMessage(ctx, options))._id).toBe('saved-id');
    expect(emit.mock.calls.length).toBe(broadcasts);
    expect(createOrUpdateHistory).toHaveBeenCalledTimes(1);
});

test.each(['bot:key:request', 'watch:user:room:request', 'client:user:request'])('admin removal retains %s and erases content', async (bridgeKey) => {
    const saved = { _id: 'e'.repeat(24), from: 'bot', to: 'c'.repeat(24), content: 'remove me', bridgeKey, deleted: false, save: jest.fn() };
    (Message.findOne as jest.Mock).mockResolvedValue(saved);
    await deleteMessage({ data: { messageId: saved._id }, socket: { user: 'admin', isAdmin: true, emit: jest.fn() } } as any);
    expect(saved.deleted).toBe(true);
    expect(saved.bridgeKey).toBe(bridgeKey);
    expect(saved.content).toBe('');
    expect(saved.save).toHaveBeenCalled();
    expect(Message.deleteOne).not.toHaveBeenCalled();
});

test('retrying a client message returns the same receipt without another broadcast or reservation', async () => {
    const emit = jest.fn();
    const ctx: any = { data: { to: 'room', type: 'text', content: 'hello', requestId: 'client-attempt-001' }, socket: { user: 'user', isAdmin: false, emit } };
    let saved: any;
    (Message.create as jest.Mock).mockImplementationOnce(async (document) => (saved = { ...document, _id: 'message-1' }))
        .mockRejectedValueOnce({ code: 11000 }).mockRejectedValueOnce({ code: 11000 });
    (Message.findOne as jest.Mock).mockImplementation(async () => saved);
    const socketQueries = (Socket.find as jest.Mock).mock.calls.length;
    expect((await sendMessage(ctx))._id).toBe('message-1');
    const broadcasts = emit.mock.calls.length;
    expect((await sendMessage(ctx))._id).toBe('message-1');
    expect(emit.mock.calls.length).toBe(broadcasts);
    expect((Socket.find as jest.Mock).mock.calls.length - socketQueries).toBe(1);
    expect(ClientCommand.create).not.toHaveBeenCalled();
    expect(saved.bridgeKey).toBe('client:user:client-attempt-001');
    await expect(sendMessage({ ...ctx, data: { ...ctx.data, content: 'different' } })).rejects.toThrow('同一发送编号');
});

test('music commands reserve before side effects and replay the saved receipt', async () => {
    const emit = jest.fn();
    const ctx: any = { data: { to: 'room', type: 'text', content: '/music skip', requestId: 'client-attempt-002' }, socket: { user: 'user', isAdmin: false, emit } };
    let reservation: any;
    let saved: any;
    (executeMusicCommand as jest.Mock).mockImplementationOnce(async () => {
        expect(reservation).toBeDefined();
        return '已切歌';
    });
    (ClientCommand.create as jest.Mock).mockImplementationOnce(async (document) => { reservation = document; })
        .mockRejectedValueOnce({ code: 11000 });
    (ClientCommand.updateOne as jest.Mock).mockImplementationOnce(async (_filter, update) => { reservation.count = update.$set.count; });
    (ClientCommand.findById as jest.Mock).mockReturnValue({ lean: async () => reservation });
    (Message.create as jest.Mock).mockImplementationOnce(async (document) => (saved = { ...document, _id: 'command-1' }));
    (Message.find as jest.Mock).mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => [saved] }) }) });
    expect((await sendMessage(ctx))._id).toBe('command-1');
    const broadcasts = emit.mock.calls.length;
    expect((await sendMessage(ctx))._id).toBe('command-1');
    expect(emit.mock.calls.length).toBe(broadcasts);
    expect(executeMusicCommand).toHaveBeenCalledTimes(1);
});
