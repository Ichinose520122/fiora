/** @jest-environment node */
import config from '@fiora/config/server';
import User from '@fiora/database/mongoose/models/user';
import Group from '@fiora/database/mongoose/models/group';
import Friend from '@fiora/database/mongoose/models/friend';
import { register, login, loginByToken, addFriend } from '../src/routes/user';
import { joinGroup } from '../src/routes/group';
import getLinkmanAccess from '../src/utils/linkmanAccess';

jest.mock('@fiora/database/mongoose/models/user', () => ({
    findOne: jest.fn(),
    create: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/group', () => ({
    findOne: jest.fn(),
    updateOne: jest.fn(),
    find: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/socket', () => ({
    updateOne: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/friend', () => ({
    find: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/notification', () => ({
    find: jest.fn(),
}));
jest.mock('@fiora/database/redis/initRedis', () => ({
    Redis: {
        get: jest.fn(),
        set: jest.fn(),
        consume: async () => true,
        Minute: 60,
    },
    getNewUserKey: jest.fn(),
    getRegisterAttemptIpKey: jest.fn(),
    getNewRegisteredUserIpKey: jest.fn(),
}));
jest.mock('bcryptjs', () => ({
    genSalt: jest.fn(),
    hash: jest.fn(),
    compare: async () => true,
}));

const id = '111111111111111111111111';
const other = '222222222222222222222222';
const waiting = '333333333333333333333333';
const main = '444444444444444444444444';
const user = {
    _id: id,
    username: 'visitor',
    createTime: new Date(),
    save: jest.fn(),
};
function context(data = {}): any {
    return {
        data: {
            username: 'visitor',
            password: 'example',
            environment: 'test',
            ...data,
        },
        socket: { join: jest.fn(), ip: '127.0.0.1' },
    };
}
beforeEach(() => {
    jest.resetAllMocks();
    config.inviteCode = 'valid';
    config.disableRegister = false;
    config.enableTemporaryUser = true;
    (User.create as jest.Mock).mockResolvedValue(user);
    (Group.updateOne as jest.Mock).mockResolvedValue({ n: 1 });
    (Group.findOne as jest.Mock).mockImplementation((filter) => ({
        _id: filter.isTemporary ? waiting : main,
    }));
});

it.each([undefined, '', '  '])(
    'places a registration with code %p only in the waiting room',
    async (inviteCode) => {
        const ctx = context({ inviteCode });
        const result = await register(ctx);
        expect(result).toMatchObject({
            isTemporary: true,
            isAdmin: false,
            groups: [{ _id: waiting }],
            friends: [],
        });
        expect(User.create).toHaveBeenCalledWith(
            expect.objectContaining({ temporaryGroup: waiting }),
        );
        expect(Group.updateOne).toHaveBeenCalledTimes(1);
        expect(Group.updateOne).toHaveBeenCalledWith(
            { _id: waiting },
            { $addToSet: { members: id } },
        );
        expect(ctx.socket.temporaryGroup).toBe(waiting);
        expect(ctx.socket.join).toHaveBeenCalledWith(waiting);
    },
);

it('accepts a valid invitation and rejects invalid and disabled registrations', async () => {
    const ctx = context({ inviteCode: ' valid ' });
    await expect(register(ctx)).resolves.toMatchObject({
        isTemporary: false,
        groups: [{ _id: main }],
    });
    expect(ctx.socket.join).toHaveBeenCalledWith(main);
    await expect(register(context({ inviteCode: 'invalid' }))).rejects.toThrow(
        '邀请码无效',
    );
    await expect(register(context({ inviteCode: [] }))).rejects.toThrow(
        '邀请码格式错误',
    );
    config.enableTemporaryUser = false;
    await expect(register(context())).rejects.toThrow('请输入注册邀请码');
    config.disableRegister = true;
    await expect(register(context())).rejects.toThrow('禁用');
    await expect(register(context({ inviteCode: 'valid' }))).rejects.toThrow(
        '禁用',
    );
    expect(User.create).toHaveBeenCalledTimes(1);
});

it('keeps the restriction on password and token login and drops it after approval', async () => {
    config.inviteCode = '';
    const result: any = await register(context());
    (User.findOne as jest.Mock).mockResolvedValue({
        ...user,
        temporaryGroup: waiting,
    });
    (Group.find as jest.Mock).mockResolvedValue([{ _id: waiting }]);
    await expect(login(context())).resolves.toMatchObject({
        isTemporary: true,
        friends: [],
    });
    const ctx = context({ token: result.token });
    await expect(loginByToken(ctx)).resolves.toMatchObject({
        isTemporary: true,
        friends: [],
    });
    expect(ctx.socket.temporaryGroup).toBe(waiting);
    expect(User.findOne).toHaveBeenCalledWith(
        { _id: id },
        expect.objectContaining({ temporaryGroup: 1 }),
    );
    expect(Group.find).toHaveBeenCalledWith(
        { members: id, _id: waiting, isTemporary: true },
        expect.anything(),
    );
    expect(Friend.find).not.toHaveBeenCalled();
    (User.findOne as jest.Mock).mockResolvedValue(user);
    (Group.find as jest.Mock).mockResolvedValue([{ _id: main }]);
    (Friend.find as jest.Mock).mockReturnValue({ populate: async () => [] });
    const fresh = context({ token: result.token });
    await expect(loginByToken(fresh)).resolves.toMatchObject({
        isTemporary: false,
        groups: [{ _id: main }],
    });
    expect(fresh.socket.temporaryGroup).toBeUndefined();
    expect(fresh.socket.join).toHaveBeenCalledWith(main);
});

it('prevents ordinary accounts from joining the waiting room or contacting a pending user', async () => {
    (User.findOne as jest.Mock).mockResolvedValue({
        ...user,
        temporaryGroup: waiting,
    });
    (Group.findOne as jest.Mock).mockResolvedValue({
        isTemporary: true,
        members: [id],
    });
    const ctx = context({ userId: id, groupId: waiting });
    ctx.socket.user = other;
    await expect(addFriend(ctx)).rejects.toThrow('尚未通过');
    await expect(getLinkmanAccess(other, id + other)).rejects.toThrow(
        '尚未通过',
    );
    await expect(joinGroup(ctx)).rejects.toThrow('仅限');
});
