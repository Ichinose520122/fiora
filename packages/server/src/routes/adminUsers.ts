import assert from 'assert';
import config from '@fiora/config/server';
import User from '@fiora/database/mongoose/models/user';
import approveMembership from '@fiora/database/mongoose/approveMembership';

async function requireAdministrator(ctx: Context<unknown>) {
    assert(ctx.socket.user, '请先登录');
    const actor = await User.findById(ctx.socket.user, { isAdmin: 1 }).lean();
    assert(
        actor &&
            (actor.isAdmin || config.administrator.includes(String(actor._id))),
        '你不是管理员',
    );
}

export async function approveTemporaryUser(ctx: Context<{ userId: string }>) {
    await requireAdministrator(ctx);
    const { userId } = ctx.data;
    assert(
        typeof userId === 'string' && /^[a-f0-9]{24}$/.test(userId),
        '用户 ID 无效',
    );
    await approveMembership(userId);
    // Reconnect all devices with their existing tokens and fresh room lists.
    ctx.socket.invalidateSessions(userId);
    return { userId };
}

export async function getPendingUsers(
    ctx: Context<{ page?: number; keyword?: string }>,
) {
    await requireAdministrator(ctx);
    const { page = 1, keyword = '' } = ctx.data;
    assert(Number.isSafeInteger(page) && page > 0, '页码格式错误');
    assert(
        typeof keyword === 'string' && keyword.length <= 64,
        '搜索内容最多 64 个字符',
    );
    const search = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter = {
        temporaryGroup: { $exists: true },
        ...(search ? { username: { $regex: search, $options: 'i' } } : {}),
    };
    const pageSize = 10;
    const total = await User.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(page, pages);
    const users = await User.find(filter, { username: 1, createTime: 1 })
        .sort({ createTime: 1, _id: 1 })
        .skip((currentPage - 1) * pageSize)
        .limit(pageSize)
        .lean();
    return { users, page: currentPage, pages, total };
}
