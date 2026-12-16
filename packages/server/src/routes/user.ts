import bcrypt from 'bcryptjs';
import assert, { AssertionError } from 'assert';
import jwt from 'jwt-simple';
import { Types } from '@fiora/database/mongoose';

import config from '@fiora/config/server';
import approveMembership from '@fiora/database/mongoose/approveMembership';
import getRandomAvatar from '@fiora/utils/getRandomAvatar';
import { NAME_REGEXP, SALT_ROUNDS } from '@fiora/utils/const';
import User, { UserDocument } from '@fiora/database/mongoose/models/user';
import Group from '@fiora/database/mongoose/models/group';
import Friend, { FriendDocument } from '@fiora/database/mongoose/models/friend';
import Socket from '@fiora/database/mongoose/models/socket';
import Message, {
    handleInviteV2Messages,
} from '@fiora/database/mongoose/models/message';
import Notification from '@fiora/database/mongoose/models/notification';
import {
    getNewRegisteredUserIpKey,
    getNewUserKey,
    getRegisterAttemptIpKey,
    Redis,
} from '@fiora/database/redis/initRedis';

const { isValid } = Types.ObjectId;

/** 一天时间 */
const OneDay = 1000 * 60 * 60 * 24;

interface Environment {
    /** 客户端系统 */
    os: string;
    /** 客户端浏览器 */
    browser: string;
    /** 客户端环境信息 */
    environment: string;
}

/**
 * 生成jwt token
 * @param user 用户
 * @param environment 客户端环境信息
 */
function generateToken(user: string, environment: string, tokenVersion = 0) {
    return jwt.encode(
        {
            user,
            environment,
            tokenVersion,
            expires: Date.now() + config.tokenExpiresTime,
        },
        config.jwtSecret,
    );
}

/**
 * 处理注册时间不满24小时的用户
 * @param user 用户
 */
async function handleNewUser(user: UserDocument) {
    // 将用户添加到新用户列表, 24小时后删除
    if (Date.now() - user.createTime.getTime() < OneDay) {
        const userId = user._id.toString();
        await Redis.set(getNewUserKey(userId), userId, Redis.Day);
    }
}

async function getUserNotificationTokens(user: UserDocument) {
    const notifications = (await Notification.find({ user })) || [];
    return notifications.map(({ token }) => token);
}

async function loginGroups(user: UserDocument) {
    // The Administrator environment variable can bootstrap the first operator.
    if (
        user.temporaryGroup &&
        (user.isAdmin || config.administrator.includes(String(user._id)))
    ) {
        await approveMembership(String(user._id));
        user.temporaryGroup = undefined;
    }
    return Group.find(
        {
            members: user._id,
            ...(user.temporaryGroup
                ? { _id: user.temporaryGroup, isTemporary: true }
                : {}),
        },
        {
            _id: 1,
            name: 1,
            avatar: 1,
            creator: 1,
            createTime: 1,
            isTemporary: 1,
        },
    );
}

/**
 * 注册新用户
 * @param ctx Context
 */
export async function register(
    ctx: Context<
        {
            username: string;
            password: string;
            inviteCode?: string;
        } & Environment
    >,
) {
    assert(!config.disableRegister, '注册功能已被禁用, 请联系管理员开通账号');

    const { username, password, inviteCode, os, browser, environment } =
        ctx.data;
    assert(typeof username === 'string' && username.trim(), '用户名不能为空');
    validateNewPassword(password);
    assert(
        inviteCode === undefined || typeof inviteCode === 'string',
        '邀请码格式错误',
    );

    assert(
        await Redis.consume(
            getRegisterAttemptIpKey(ctx.socket.ip),
            10,
            Redis.Minute * 10,
        ),
        '注册尝试次数过多，请 10 分钟后再试',
    );
    const code = inviteCode?.trim() || '';
    const isTemporary = !code;
    assert(!isTemporary || config.enableTemporaryUser, '请输入注册邀请码');
    assert(isTemporary || code === config.inviteCode?.trim(), '邀请码无效');

    assert(
        NAME_REGEXP.test(username.trim()),
        '用户名包含不支持的字符或者长度超过限制',
    );
    const user = await User.findOne({ username: username.trim() });
    assert(!user, '该用户名已存在');

    const initialGroup = await Group.findOne(
        isTemporary
            ? { isTemporary: true, isDefault: { $ne: true } }
            : { isDefault: true },
        { name: 1, avatar: 1, creator: 1, createTime: 1 },
    );
    if (!initialGroup)
        throw new AssertionError({ message: '注册群组尚未就绪，请联系管理员' });

    assert(
        await Redis.consume(
            getNewRegisteredUserIpKey(ctx.socket.ip),
            3,
            Redis.Day,
        ),
        '该 IP 在 24 小时内的注册名额已用完',
    );
    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    const hash = await bcrypt.hash(password, salt);

    let newUser = null;
    try {
        newUser = await User.create({
            username,
            salt,
            password: hash,
            avatar: getRandomAvatar(),
            ...(isTemporary ? { temporaryGroup: initialGroup._id } : {}),
            lastLoginIp: ctx.socket.ip,
        } as UserDocument);
    } catch (err) {
        if ((err as Error).name === 'ValidationError') {
            return '用户名包含不支持的字符或者长度超过限制';
        }
        throw err;
    }

    const enrolled = await Group.updateOne(
        { _id: initialGroup._id },
        { $addToSet: { members: newUser._id } },
    );
    assert(enrolled.n === 1, '注册群组不存在');
    if (!isTemporary && !initialGroup.creator) {
        const assigned = await Group.updateOne(
            { _id: initialGroup._id, creator: { $exists: false } },
            { $set: { creator: newUser._id } },
        );
        if (assigned.n) initialGroup.creator = newUser._id;
    }
    await handleNewUser(newUser);

    const token = generateToken(newUser._id.toString(), environment);

    await Socket.updateOne(
        { id: ctx.socket.id },
        {
            user: newUser._id,
            os,
            browser,
            environment,
        },
    );

    ctx.socket.temporaryGroup = isTemporary
        ? String(initialGroup._id)
        : undefined;
    ctx.socket.tokenVersion = newUser.tokenVersion ?? 0;
    ctx.socket.user = String(newUser._id);
    ctx.socket.join(String(initialGroup._id));
    return {
        _id: newUser._id,
        avatar: newUser.avatar,
        username: newUser.username,
        groups: [
            {
                _id: initialGroup._id,
                name: initialGroup.name,
                avatar: initialGroup.avatar,
                creator: initialGroup.creator,
                isTemporary,
                createTime: initialGroup.createTime,
                messages: [],
            },
        ],
        friends: [],
        token,
        isTemporary,
        isAdmin: false,
        notificationTokens: [],
    };
}

/**
 * 管理员手动创建账号。公开注册关闭时使用此接口。
 */
export async function createUser(
    ctx: Context<{ username: string; password: string }>,
) {
    const username = ctx.data.username?.trim();
    const { password } = ctx.data;
    assert(username, '用户名不能为空');
    validateNewPassword(password);

    const existUser = await User.findOne({ username });
    assert(!existUser, '该用户名已存在');

    const defaultGroup = await Group.findOne({ isDefault: true });
    if (!defaultGroup) {
        throw new AssertionError({ message: '默认群组不存在' });
    }

    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    const hash = await bcrypt.hash(password, salt);

    let newUser = null;
    try {
        newUser = await User.create({
            username,
            salt,
            password: hash,
            avatar: getRandomAvatar(),
        } as UserDocument);
    } catch (err) {
        if ((err as Error).name === 'ValidationError') {
            return '用户名包含不支持的字符或者长度超过限制';
        }
        throw err;
    }

    if (!defaultGroup.creator) {
        defaultGroup.creator = newUser._id;
    }
    defaultGroup.members.push(newUser._id);
    await defaultGroup.save();

    return {
        _id: newUser._id,
        username: newUser.username,
        avatar: newUser.avatar,
    };
}

/**
 * 账密登录
 * @param ctx Context
 */
export async function login(
    ctx: Context<{ username: string; password: string } & Environment>,
) {
    const { username, password, environment } = ctx.data;
    assert(typeof username === 'string' && username, '用户名不能为空');
    assert(typeof password === 'string' && password, '密码不能为空');

    const user = await User.findOne({ username });
    if (!user) {
        throw new AssertionError({ message: '该用户不存在' });
    }

    const isPasswordCorrect = await bcrypt.compare(password, user.password);
    assert(isPasswordCorrect, '密码错误');

    return {
        ...(await finishLogin(ctx, user)),
        token: generateToken(String(user._id), environment, user.tokenVersion),
    };
}

/**
 * token登录
 * @param ctx Context
 */
export async function loginByToken(
    ctx: Context<{ token: string } & Environment>,
) {
    const { token, environment } = ctx.data;
    assert(token, 'token不能为空');

    let payload = null;
    try {
        payload = jwt.decode(token, config.jwtSecret);
    } catch (err) {
        return '非法token';
    }

    assert(Date.now() < payload.expires, 'token已过期');
    assert.equal(environment, payload.environment, '非法登录');

    const user = await User.findOne(
        { _id: payload.user },
        {
            _id: 1,
            avatar: 1,
            username: 1,
            tag: 1,
            createTime: 1,
            isAdmin: 1,
            temporaryGroup: 1,
            tokenVersion: 1,
        },
    );
    if (!user) {
        throw new AssertionError({ message: '用户不存在' });
    }

    // Tokens issued before versioning remain valid until the first password change.
    assert(
        (payload.tokenVersion ?? 0) === (user.tokenVersion ?? 0),
        'token已过期',
    );
    return finishLogin(ctx, user);
}

async function finishLogin(ctx: Context<Environment>, user: UserDocument) {
    const { os, browser, environment } = ctx.data;
    await handleNewUser(user);

    user.lastLoginTime = new Date();
    user.lastLoginIp = ctx.socket.ip;
    await user.save();

    const groups = await loginGroups(user);

    const friends = user.temporaryGroup
        ? []
        : await Friend.find({ from: user._id }).populate('to', {
              avatar: 1,
              username: 1,
          });

    await Socket.updateOne(
        { id: ctx.socket.id },
        {
            user: user._id,
            os,
            browser,
            environment,
        },
    );

    const notificationTokens = await getUserNotificationTokens(user);
    const isAdmin =
        user.isAdmin || config.administrator.includes(user._id.toString());
    ctx.socket.temporaryGroup = user.temporaryGroup?.toString();
    ctx.socket.tokenVersion = user.tokenVersion ?? 0;
    ctx.socket.user = String(user._id);
    ctx.socket.isAdmin = isAdmin;
    groups.forEach((group) => ctx.socket.join(String(group._id)));

    return {
        _id: user._id,
        avatar: user.avatar,
        username: user.username,
        tag: user.tag,
        groups,
        friends,
        isAdmin,
        isTemporary: Boolean(user.temporaryGroup),
        notificationTokens,
    };
}

/**
 * 游客登录, 只能获取默认群组信息
 * @param ctx Context
 */
export async function guest(ctx: Context<Environment>) {
    const { os, browser, environment } = ctx.data;

    await Socket.updateOne(
        { id: ctx.socket.id },
        {
            os,
            browser,
            environment,
        },
    );

    const group = await Group.findOne(
        { isDefault: true },
        {
            _id: 1,
            name: 1,
            avatar: 1,
            createTime: 1,
            creator: 1,
        },
    );
    if (!group) {
        throw new AssertionError({ message: '默认群组不存在' });
    }
    ctx.socket.join(group._id.toString());

    const messages = await Message.find(
        { to: group._id },
        {
            type: 1,
            content: 1,
            from: 1,
            createTime: 1,
            deleted: 1,
        },
        { sort: { createTime: -1 }, limit: 15 },
    ).populate('from', { username: 1, avatar: 1 });
    await handleInviteV2Messages(messages);
    messages.reverse();

    return { messages, ...group.toObject() };
}

/**
 * 修改用户头像
 * @param ctx Context
 */
export async function changeAvatar(ctx: Context<{ avatar: string }>) {
    const { avatar } = ctx.data;
    assert(avatar, '新头像链接不能为空');

    await User.updateOne(
        { _id: ctx.socket.user },
        {
            avatar,
        },
    );

    return {};
}

/**
 * 添加好友, 单向添加
 * @param ctx Context
 */
export async function addFriend(ctx: Context<{ userId: string }>) {
    const { userId } = ctx.data;
    assert(isValid(userId), '无效的用户ID');
    assert(ctx.socket.user !== userId, '不能添加自己为好友');

    const user = await User.findOne({ _id: userId });
    if (!user) {
        throw new AssertionError({ message: '添加好友失败, 用户不存在' });
    }

    assert(!user.temporaryGroup, '对方尚未通过管理员认证');
    const friend = await Friend.find({ from: ctx.socket.user, to: user._id });
    assert(friend.length === 0, '你们已经是好友了');

    const newFriend = await Friend.create({
        from: ctx.socket.user as string,
        to: user._id,
    } as FriendDocument);

    return {
        _id: user._id,
        username: user.username,
        avatar: user.avatar,
        from: newFriend.from,
        to: newFriend.to,
    };
}

/**
 * 删除好友, 单向删除
 * @param ctx Context
 */
export async function deleteFriend(ctx: Context<{ userId: string }>) {
    const { userId } = ctx.data;
    assert(isValid(userId), '无效的用户ID');

    const user = await User.findOne({ _id: userId });
    if (!user) {
        throw new AssertionError({ message: '用户不存在' });
    }

    await Friend.deleteOne({ from: ctx.socket.user, to: user._id });
    return {};
}

/**
 * 修改用户密码
 * @param ctx Context
 */
export async function changePassword(
    ctx: Context<{ oldPassword: string; newPassword: string }>,
) {
    const { oldPassword, newPassword } = ctx.data;
    validateNewPassword(newPassword);
    assert(typeof oldPassword === 'string' && oldPassword, '旧密码不能为空');
    assert(oldPassword !== newPassword, '新密码不能与旧密码相同');

    const user = await User.findOne({ _id: ctx.socket.user });
    if (!user) {
        throw new AssertionError({ message: '用户不存在' });
    }
    const isPasswordCorrect = await bcrypt.compare(oldPassword, user.password);
    assert(isPasswordCorrect, '旧密码不正确');

    return replacePassword(ctx, user, newPassword);
}

function validateNewPassword(value: string) {
    assert(typeof value === 'string' && value.trim(), '密码不能为空');
    assert(Buffer.byteLength(value, 'utf8') <= 72, '密码不能超过 72 字节');
}

async function replacePassword(
    ctx: Context<unknown>,
    user: UserDocument,
    password: string,
) {
    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    const hash = await bcrypt.hash(password, salt);
    // Never overwrite a newer password after checking the old one.
    const updated = await User.updateOne(
        { _id: user._id, password: user.password },
        { $set: { password: hash, salt }, $inc: { tokenVersion: 1 } },
    );
    assert(updated.n === 1, '密码已发生变更，请重新登录后再试');
    ctx.socket.invalidateSessions(String(user._id));
    return { msg: 'ok' };
}

/**
 * 修改用户名
 * @param ctx Context
 */
export async function changeUsername(ctx: Context<{ username: string }>) {
    const { username } = ctx.data;
    assert(username, '新用户名不能为空');

    const user = await User.findOne({ username });
    assert(!user, '该用户名已存在, 换一个试试吧');

    const self = await User.findOne({ _id: ctx.socket.user });
    if (!self) {
        throw new AssertionError({ message: '用户不存在' });
    }

    self.username = username;
    await self.save();

    return {
        msg: 'ok',
    };
}

/**
 * 重置用户密码, 需要管理员权限
 * @param ctx Context
 */
export async function resetUserPassword(
    ctx: Context<{ username: string; newPassword: string }>,
) {
    assert(ctx.socket.isAdmin, '你不是管理员');
    const { username, newPassword } = ctx.data;
    assert(typeof username === 'string' && username.trim(), '用户名不能为空');
    validateNewPassword(newPassword);
    const user = await User.findOne({ username: username.trim() });
    if (!user) throw new AssertionError({ message: '用户不存在' });
    return replacePassword(ctx, user, newPassword);
}

/**
 * 更新用户标签, 需要管理员权限
 * @param ctx Context
 */
export async function setUserTag(
    ctx: Context<{ username: string; tag: string }>,
) {
    const { username, tag } = ctx.data;
    assert(username !== '', 'username不能为空');
    assert(tag !== '', 'tag不能为空');
    assert(
        /^([0-9a-zA-Z]{1,2}|[\u4e00-\u9eff]){1,5}$/.test(tag),
        '标签不符合要求, 允许5个汉字或者10个字母',
    );

    const user = await User.findOne({ username });
    if (!user) {
        throw new AssertionError({ message: '用户不存在' });
    }

    user.tag = tag;
    await user.save();

    const sockets = await Socket.find({ user: user._id });
    const socketIdList = sockets.map((socket) => socket.id);
    if (socketIdList.length) {
        ctx.socket.emit(socketIdList, 'changeTag', user.tag);
    }

    return {
        msg: 'ok',
    };
}

/**
 * 获取指定在线用户 ip
 */
export async function getUserIps(
    ctx: Context<{ userId: string }>,
): Promise<string[]> {
    const { userId } = ctx.data;
    assert(userId, 'userId不能为空');
    assert(isValid(userId), '不合法的userId');

    const sockets = await Socket.find({ user: userId });
    const ipList = sockets.map((socket) => socket.ip) || [];
    return Array.from(new Set(ipList));
}

const UserOnlineStatusCacheExpireTime = 1000 * 10;
const userOnlineStatusCache: Record<
    string,
    {
        value: boolean;
        expireTime: number;
    }
> = {};

export function _invalidateUserOnlineStatusCache(userId?: string) {
    if (userId) {
        delete userOnlineStatusCache[userId];
        return;
    }
    Object.keys(userOnlineStatusCache).forEach(
        (cachedUserId) => delete userOnlineStatusCache[cachedUserId],
    );
}

export async function getUserOnlineStatus(ctx: Context<{ userId: string }>) {
    const { userId } = ctx.data;
    assert(userId, 'userId不能为空');
    assert(isValid(userId), '不合法的userId');

    const cachedStatus = userOnlineStatusCache[userId];
    if (cachedStatus && cachedStatus.expireTime > Date.now()) {
        return {
            isOnline: cachedStatus.value,
        };
    }

    const isOnline = !!(await Socket.findOne(
        { user: userId },
        { _id: 1 },
    ).lean());
    userOnlineStatusCache[userId] = {
        value: isOnline,
        expireTime: Date.now() + UserOnlineStatusCacheExpireTime,
    };
    return {
        isOnline,
    };
}
