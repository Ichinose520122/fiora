/** @jest-environment node */
import User from '@fiora/database/mongoose/models/user';
import Group from '@fiora/database/mongoose/models/group';
import {
    approveTemporaryUser,
    getPendingUsers,
} from '../src/routes/adminUsers';

jest.mock('@fiora/config/server', () => ({ administrator: [] }));
jest.mock('@fiora/database/mongoose/models/user', () => ({
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
}));
jest.mock('@fiora/database/mongoose/models/group', () => ({
    findOne: jest.fn(),
    updateOne: jest.fn(),
}));

const userId = '111111111111111111111111';
const ctx: any = {
    data: { userId },
    socket: { user: 'admin', isAdmin: true, invalidateSessions: jest.fn() },
};
const query = (value: any) => ({ lean: async () => value });

beforeEach(() => {
    jest.resetAllMocks();
    (User.findById as jest.Mock).mockImplementation((id) =>
        query(
            id === 'admin' ? { isAdmin: true } : { temporaryGroup: 'waiting' },
        ),
    );
    (Group.findOne as jest.Mock).mockReturnValue(query({ _id: 'main' }));
    (Group.updateOne as jest.Mock).mockResolvedValue({ n: 1 });
    (User.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: userId });
});

it('checks current administrator privileges even for an elevated socket', async () => {
    (User.findById as jest.Mock).mockReturnValueOnce(query({ isAdmin: false }));
    await expect(approveTemporaryUser(ctx)).rejects.toThrow('你不是管理员');
    expect(Group.updateOne).not.toHaveBeenCalled();
});

it('enrolls once, leaves the waiting room, clears only the restriction and reconnects all devices', async () => {
    await expect(approveTemporaryUser(ctx)).resolves.toEqual({ userId });
    expect(Group.updateOne).toHaveBeenCalledWith(
        { _id: 'main', isDefault: true },
        { $addToSet: { members: userId } },
    );
    expect(Group.updateOne).toHaveBeenCalledWith(
        { _id: 'waiting', isTemporary: true },
        { $pull: { members: userId } },
    );
    expect(User.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: userId, temporaryGroup: 'waiting' },
        { $unset: { temporaryGroup: 1 } },
    );
    expect(ctx.socket.invalidateSessions).toHaveBeenCalledWith(userId);
});

it('keeps restrictions on failed enrollment and permits a retry', async () => {
    (Group.updateOne as jest.Mock).mockResolvedValueOnce({ n: 0 });
    await expect(approveTemporaryUser(ctx)).rejects.toThrow();
    expect(User.findOneAndUpdate).not.toHaveBeenCalled();
    expect(ctx.socket.invalidateSessions).not.toHaveBeenCalled();
    await expect(approveTemporaryUser(ctx)).resolves.toEqual({ userId });
});

it('does not change an existing full member on duplicate approval', async () => {
    (User.findById as jest.Mock).mockReturnValue(query({ isAdmin: true }));
    await expect(approveTemporaryUser(ctx)).rejects.toThrow('已通过认证');
    expect(Group.updateOne).not.toHaveBeenCalled();
});

it('limits the queue to pending accounts, escapes search and clamps the page', async () => {
    (User.countDocuments as jest.Mock).mockResolvedValue(11);
    const cursor = {
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: async () => [],
    };
    (User.find as jest.Mock).mockReturnValue(cursor);
    await expect(
        getPendingUsers({ ...ctx, data: { page: 5, keyword: 'a.b' } }),
    ).resolves.toEqual({
        users: [],
        page: 2,
        pages: 2,
        total: 11,
    });
    expect(User.find).toHaveBeenCalledWith(
        {
            temporaryGroup: { $exists: true },
            username: { $regex: 'a\\.b', $options: 'i' },
        },
        { username: 1, createTime: 1 },
    );
    expect(cursor.skip).toHaveBeenCalledWith(10);
    expect(cursor.limit).toHaveBeenCalledWith(10);
});
