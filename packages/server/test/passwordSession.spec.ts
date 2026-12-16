/** @jest-environment node */
import bcrypt from 'bcryptjs';
import jwt from 'jwt-simple';
import config from '@fiora/config/server';
import User from '@fiora/database/mongoose/models/user';
import {
    changePassword,
    loginByToken,
    resetUserPassword,
} from '../src/routes/user';
import {
    expireUserSessions,
    validateSocketSession,
} from '../src/utils/socketSession';

jest.mock('@fiora/database/mongoose/models/user', () => ({
    findOne: jest.fn(),
    findById: jest.fn(),
    updateOne: jest.fn(),
}));
jest.mock('@fiora/database/redis/initRedis', () => ({}));

const user = {
    _id: 'account',
    password: bcrypt.hashSync('original', 4),
    tokenVersion: 1,
};
const ctx: any = {
    socket: { user: 'account', isAdmin: true, invalidateSessions: jest.fn() },
    data: {
        username: 'user',
        oldPassword: 'original',
        newPassword: '  new password  ',
    },
};

beforeEach(() => {
    jest.resetAllMocks();
    (User.findOne as jest.Mock).mockResolvedValue(user);
    (User.updateOne as jest.Mock).mockResolvedValue({ n: 1 });
});

it.each([changePassword, resetUserPassword])(
    'updates the hash and version together and never echoes credentials',
    async (handler) => {
        expect(await handler(ctx)).toEqual({ msg: 'ok' });
        const [filter, update] = (User.updateOne as jest.Mock).mock.calls[0];
        expect(filter).toEqual({ _id: user._id, password: user.password });
        expect(update.$inc).toEqual({ tokenVersion: 1 });
        expect(
            await bcrypt.compare(ctx.data.newPassword, update.$set.password),
        ).toBe(true);
        expect(ctx.socket.invalidateSessions).toHaveBeenCalledWith(user._id);
    },
);

it.each([undefined, '  ', '密'.repeat(25)])(
    'rejects a missing, blank or truncated reset password',
    async (newPassword) => {
        await expect(
            resetUserPassword({
                ...ctx,
                data: { username: 'user', newPassword },
            }),
        ).rejects.toThrow();
        expect(User.updateOne).not.toHaveBeenCalled();
    },
);

it('rejects a non-admin, incorrect old password and a racing change', async () => {
    await expect(
        resetUserPassword({ ...ctx, socket: { isAdmin: false } }),
    ).rejects.toThrow('管理员');
    await expect(
        changePassword({
            ...ctx,
            data: { ...ctx.data, oldPassword: 'incorrect' },
        }),
    ).rejects.toThrow('旧密码');
    (User.updateOne as jest.Mock).mockResolvedValueOnce({ n: 0 });
    await expect(changePassword(ctx)).rejects.toThrow('变更');
    expect(ctx.socket.invalidateSessions).not.toHaveBeenCalled();
});

it('rejects an older unversioned token after reset', async () => {
    const token = jwt.encode(
        { user: 'account', environment: 'test', expires: Date.now() + 10000 },
        config.jwtSecret,
    );
    await expect(
        loginByToken({ ...ctx, data: { token, environment: 'test' } }),
    ).rejects.toThrow('过期');
});

function peer(id = 'account'): any {
    return {
        data: { user: id, tokenVersion: 1, isAdmin: true },
        rooms: new Set(['socket', 'group']),
        leave: jest.fn(),
        conn: { close: jest.fn() },
    };
}

it('removes only the affected sessions from rooms before closing their transports', async () => {
    const a = peer(),
        b = peer(),
        other = peer('other');
    expireUserSessions(
        {
            nsp: {
                sockets: new Map([
                    [1, a],
                    [2, b],
                    [3, other],
                ]),
            },
        } as any,
        'account',
    );
    expect(a.leave).toHaveBeenCalledTimes(2);
    expect(b.data.user).toBeUndefined();
    expect(other.leave).not.toHaveBeenCalled();
    await new Promise((resolve) => setImmediate(resolve));
    expect(a.conn.close).toHaveBeenCalledTimes(1);
    expect(b.conn.close).toHaveBeenCalledTimes(1);
    expect(other.conn.close).not.toHaveBeenCalled();
});

it('refreshes admin status and rejects a stale session version', async () => {
    (User.findById as jest.Mock).mockReturnValue({ lean: async () => user });
    const s = peer();
    expect(await validateSocketSession(s)).toBe(true);
    expect(s.data.isAdmin).toBe(false);
    s.data.tokenVersion = 0;
    expect(await validateSocketSession(s)).toBe(false);
    expect(s.data.sessionExpired).toBe(true);
});
