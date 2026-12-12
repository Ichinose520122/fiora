/* eslint-disable no-await-in-loop */
/* eslint-disable no-restricted-syntax */
import assert, { AssertionError } from 'assert';
import { createHash } from 'crypto';
import { Types } from '@fiora/database/mongoose';
import { Expo, ExpoPushErrorTicket } from 'expo-server-sdk';

import xss from '@fiora/utils/xss';
import logger from '@fiora/utils/logger';
import User from '@fiora/database/mongoose/models/user';
import Group from '@fiora/database/mongoose/models/group';
import Message, {
    ClientCommand,
    handleInviteV2Message,
    handleInviteV2Messages,
    MessageDocument,
} from '@fiora/database/mongoose/models/message';
import Notification from '@fiora/database/mongoose/models/notification';
import History, {
    createOrUpdateHistory,
} from '@fiora/database/mongoose/models/history';
import Socket from '@fiora/database/mongoose/models/socket';

import {
    DisableSendMessageKey,
    DisableNewUserSendMessageKey,
    Redis,
} from '@fiora/database/redis/initRedis';
import client from '../../../config/client';
import getLinkmanAccess from '../utils/linkmanAccess';
import { executeMusicCommand } from '../music/commands';
import { _watchInvitation } from './watch';
import { dispatchBotMessage } from '../bot/gateway';
import { preparePixivImages } from '../utils/pixiv';
import { pixivDirectImage } from '@fiora/utils/pixiv';

const { isValid } = Types.ObjectId;

/** 初次获取历史消息数 */
const FirstTimeMessagesCount = 15;
/** 每次调用接口获取的历史消息数 */
const EachFetchMessagesCount = 30;

const OneYear = 365 * 24 * 3600 * 1000;

/** 石头剪刀布, 用于随机生成结果 */
const RPS = ['石头', '剪刀', '布'];

async function pushNotification(
    notificationTokens: string[],
    message: MessageDocument,
    groupName?: string,
) {
    const expo = new Expo({});

    const content =
        message.type === 'text' ? message.content : `[${message.type}]`;
    const pushMessages = notificationTokens.map((notificationToken) => ({
        to: notificationToken,
        sound: 'default',
        title: groupName || (message.from as any).username,
        body: groupName
            ? `${(message.from as any).username}: ${content}`
            : content,
        data: { focus: message.to },
    }));

    const chunks = expo.chunkPushNotifications(pushMessages as any);
    for (const chunk of chunks) {
        try {
            const results = await expo.sendPushNotificationsAsync(chunk);
            results.forEach((result) => {
                const { status, message: errMessage } =
                    result as ExpoPushErrorTicket;
                if (status === 'error') {
                    logger.warn('[Notification]', errMessage);
                }
            });
        } catch (error) {
            logger.error('[Notification]', (error as Error).message);
        }
    }
}

/**
 * 发送消息
 * 如果是发送给群组, to是群组id
 * 如果是发送给个人, to是俩人id按大小序拼接后的值
 * @param ctx Context
 */
export async function sendMessage(ctx: Context<SendMessageData>, options: { literalText?: boolean; bridgeKey?: string } = {}) {
    const [disableSendMessage, disableNewUserSendMessage] = await Promise.all([
        Redis.get(DisableSendMessageKey), Redis.get(DisableNewUserSendMessageKey),
    ]);
    assert(disableSendMessage !== 'true' || ctx.socket.isAdmin, '全员禁言中');

    if (disableNewUserSendMessage === 'true') {
        const user = await User.findById(ctx.socket.user);
        const isNewUser =
            user && user.createTime.getTime() > Date.now() - OneYear;
        assert(
            ctx.socket.isAdmin || !isNewUser,
            '新用户禁言中，请稍后再试并友善交流',
        );
    }

    const { to, content } = ctx.data;
    let { type = 'text' } = ctx.data;
    assert(to, 'to不能为空');
    assert(typeof content === 'string', '消息内容必须是字符串');
    assert(
        ['text', 'image', 'file', 'code', 'inviteV2'].includes(type),
        '不支持的消息类型',
    );

    const { group: toGroup, user: toUser } = await getLinkmanAccess(
        ctx.socket.user,
        to,
    );

    if (type === 'text') assert(content.length <= 2048, '消息长度过长');
    const { requestId } = ctx.data;
    let clientKey = '';
    let digest = '';
    if (!options.bridgeKey && requestId !== undefined) {
        assert(typeof requestId === 'string' && /^[a-zA-Z0-9_-]{12,128}$/.test(requestId), '消息发送编号无效');
        clientKey = `client:${ctx.socket.user}:${requestId}`;
        digest = createHash('sha256').update(JSON.stringify([to, type, content])).digest('hex');
        await Message.init();
    }
    const command = type === 'text' && !options.literalText ? content.trim() : '';
    const pixiv = /^\/\s*pixiv(?:\s|$)/i.test(command)
        || (/^https:\/\//i.test(command) && !!pixivDirectImage(command));
    const music = /^\/music(?:\s|$)/.test(command);
    const commandKey = clientKey && (pixiv || music) ? clientKey : '';

    const user = await User.findOne(
        { _id: ctx.socket.user },
        { username: 1, avatar: 1, tag: 1, tagStyle: 1 },
    );
    assert(user, '用户不存在');
    const from = user!.toObject();

    async function receipt(message: MessageDocument) {
        const result = { _id: message._id, createTime: message.createTime, from, to: message.to,
            type: message.type, content: message.deleted ? '' : message.content, deleted: message.deleted };
        if (!result.deleted) await handleInviteV2Message(result);
        return result;
    }

    if (commandKey) {
        try {
            await ClientCommand.create({ _id: commandKey, digest });
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
            const request = await ClientCommand.findById(commandKey).lean();
            assert(request?.digest === digest, '同一发送编号不能用于不同的消息');
            assert(request?.count, '命令处理结果尚未确认，请先检查聊天记录');
            const parts = await Message.find({ bridgeKey: { $regex: `^${commandKey}:` } })
                .sort({ createTime: 1, _id: 1 }).limit(request!.count!).lean();
            assert(parts.length === request!.count, '命令处理结果尚未确认，请先检查聊天记录');
            const [first, ...additionalMessages] = await Promise.all(parts.map((part) => receipt(part as MessageDocument)));
            return additionalMessages.length ? { ...first, additionalMessages } : first;
        }
    }

    let messageContent = content;
    let pixivImages: string[] | undefined;
    if (type === 'text') {
        const rollRegex = /^-roll( ([0-9]*))?$/;
        if (options.literalText) {
            // Cinema comments are plain text; never execute chat commands here.
        } else if (pixiv) {
            try {
                pixivImages = await preparePixivImages(messageContent.trim(), ctx.socket.user);
                type = 'image';
                [messageContent] = pixivImages;
            } catch (error) {
                type = 'system';
                messageContent = JSON.stringify({
                    command: 'pixiv',
                    value: 'Pixiv 发图未完成：' + (error instanceof AssertionError ? error.message : '服务暂时不可用，请稍后重试'),
                });
            }
            // Downloads can take time; membership must still hold before publishing.
            await getLinkmanAccess(ctx.socket.user, to);
        } else if (/^\/watch(?:\s|$)/i.test(messageContent.trim())) {
            type = 'system';
            messageContent = JSON.stringify(_watchInvitation(messageContent));
        } else if (music) {
            type = 'system';
            messageContent = JSON.stringify({
                command: 'music',
                value: await executeMusicCommand(ctx, messageContent.trim()),
            });
        } else if (rollRegex.test(messageContent)) {
            const regexResult = rollRegex.exec(messageContent);
            if (regexResult) {
                let numberStr = regexResult[1] || '100';
                if (numberStr.length > 5) {
                    numberStr = '99999';
                }
                const number = parseInt(numberStr, 10);
                type = 'system';
                messageContent = JSON.stringify({
                    command: 'roll',
                    value: Math.floor(Math.random() * (number + 1)),
                    top: number,
                });
            }
        } else if (/^-rps$/.test(messageContent)) {
            type = 'system';
            messageContent = JSON.stringify({
                command: 'rps',
                value: RPS[Math.floor(Math.random() * RPS.length)],
            });
        }
        messageContent = xss(messageContent);
    } else if (type === 'file') {
        const file: { size: number } = JSON.parse(content);
        assert(file.size < client.maxFileSize, '要发送的文件过大');
        messageContent = content;
    } else if (type === 'inviteV2') {
        const shareTargetGroup = await Group.findOne({ _id: content });
        if (!shareTargetGroup) {
            throw new AssertionError({ message: '目标群组不存在' });
        }
        const user = await User.findOne({ _id: ctx.socket.user });
        if (!user) {
            throw new AssertionError({ message: '用户不存在' });
        }
        messageContent = JSON.stringify({
            inviter: user._id,
            group: shareTargetGroup._id,
        });
    }

    const batch = pixivImages || [messageContent];
    // The sparse unique index must be ready before accepting retryable bridge writes.
    if (options.bridgeKey) await Message.init();
    const sent: any[] = [];
    const createdAt = Date.now();
    let privateTargets: string[] | undefined;
    for (let index = 0; index < batch.length; index += 1) {
        const bridgeKey = commandKey ? `${commandKey}:${index}` : options.bridgeKey || clientKey;
        const document = {
            from: ctx.socket.user,
            to,
            type,
            content: batch[index],
            createTime: new Date(createdAt + index),
            ...(bridgeKey ? { bridgeKey } : {}),
            ...(clientKey && !commandKey ? { requestDigest: digest } : {}),
        } as MessageDocument;
        let message;
        try {
            message = await Message.create(document);
        } catch (error) {
            if (!bridgeKey || commandKey || (error as { code?: number }).code !== 11000) throw error;
            // A retry after a lost acknowledgement must not create or broadcast a duplicate.
            const existing = await Message.findOne({ bridgeKey });
            if (!existing) throw error;
            if (clientKey) assert(existing.requestDigest === digest, '同一发送编号不能用于不同的消息');
            return receipt(existing);
        }

        const messageData = {
            _id: message._id,
            createTime: message.createTime,
            from,
            to,
            type,
            content: message.content,
        };
        if (type === 'inviteV2') {
            await handleInviteV2Message(messageData);
        }
        dispatchBotMessage(messageData);

        if (toGroup) {
            ctx.socket.emit(toGroup._id.toString(), 'message', messageData);

            const notifications = index === 0 ? await Notification.find({
                user: {
                    $in: toGroup.members,
                },
            }) : [];
            const notificationTokens: string[] = [];
            notifications.forEach((notification) => {
                // Messages sent by yourself don’t push notification to yourself
                if (
                    notification.user._id.toString() === ctx.socket.user.toString()
                ) {
                    return;
                }
                notificationTokens.push(notification.token);
            });
            if (index === 0 && notificationTokens.length) {
                pushNotification(
                    notificationTokens,
                    messageData as unknown as MessageDocument,
                    toGroup.name,
                );
            }
        } else {
            if (!privateTargets) {
                const sockets = await Socket.find({ user: { $in: [ctx.socket.user, toUser?._id] } }, { id: 1 });
                privateTargets = sockets.map((socket) => socket.id);
            }
            if (privateTargets.length) ctx.socket.emit(privateTargets, 'message', messageData);

            const notificationTokens = index === 0 ? await Notification.find({ user: toUser }) : [];
            if (index === 0 && notificationTokens.length) {
                pushNotification(
                    notificationTokens.map(({ token }) => token),
                    messageData as unknown as MessageDocument,
                );
            }
        }

        if (index === batch.length - 1) {
            await createOrUpdateHistory(ctx.socket.user.toString(), to, message._id);
        }

        sent.push(messageData);
    }
    if (commandKey) await ClientCommand.updateOne({ _id: commandKey }, { $set: { count: sent.length } });
    return batch.length > 1 ? { ...sent[0], additionalMessages: sent.slice(1) } : sent[0];
}

/**
 * 获取一组联系人的最后历史消息
 * @param ctx Context
 */
export async function getLinkmansLastMessages(
    ctx: Context<{ linkmans: string[] }>,
) {
    const { linkmans } = ctx.data;
    assert(Array.isArray(linkmans), '参数linkmans应该是Array');
    assert(linkmans.length <= 100, '联系人数量超过限制');
    await Promise.all(
        linkmans.map((linkmanId) =>
            getLinkmanAccess(ctx.socket.user, linkmanId),
        ),
    );

    const promises = linkmans.map(async (linkmanId) => {
        const messages = await Message.find(
            { to: linkmanId },
            {
                type: 1,
                content: 1,
                from: 1,
                createTime: 1,
                deleted: 1,
            },
            { sort: { createTime: -1 }, limit: FirstTimeMessagesCount },
        ).populate('from', {
            username: 1,
            avatar: 1,
            tag: 1,
            tagStyle: 1,
        });
        await handleInviteV2Messages(messages);
        return messages;
    });
    const results = await Promise.all(promises);
    type Messages = {
        [linkmanId: string]: MessageDocument[];
    };
    const messages = linkmans.reduce((result: Messages, linkmanId, index) => {
        result[linkmanId] = (results[index] || []).reverse();
        return result;
    }, {});

    return messages;
}

export async function getLinkmansLastMessagesV2(
    ctx: Context<{ linkmans: string[] }>,
) {
    const { linkmans } = ctx.data;
    assert(Array.isArray(linkmans), '参数linkmans应该是Array');
    assert(linkmans.length <= 100, '联系人数量超过限制');
    await Promise.all(
        linkmans.map((linkmanId) =>
            getLinkmanAccess(ctx.socket.user, linkmanId),
        ),
    );

    const histories = await History.find({
        user: ctx.socket.user.toString(),
        linkman: {
            $in: linkmans,
        },
    });
    const historyMap = histories
        .filter(Boolean)
        .reduce((result: { [linkman: string]: string }, history) => {
            result[history.linkman] = history.message;
            return result;
        }, {});

    const linkmansMessages = await Promise.all(
        linkmans.map(async (linkmanId) => {
            const messages = await Message.find(
                { to: linkmanId },
                {
                    type: 1,
                    content: 1,
                    from: 1,
                    createTime: 1,
                    deleted: 1,
                },
                {
                    sort: { createTime: -1 },
                    limit: historyMap[linkmanId] ? 100 : FirstTimeMessagesCount,
                },
            ).populate('from', {
                username: 1,
                avatar: 1,
                tag: 1,
                tagStyle: 1,
            });
            await handleInviteV2Messages(messages);
            return messages;
        }),
    );

    type ResponseData = {
        [linkmanId: string]: {
            messages: MessageDocument[];
            unread: number;
        };
    };
    const responseData = linkmans.reduce(
        (result: ResponseData, linkmanId, index) => {
            const messages = linkmansMessages[index];
            if (historyMap[linkmanId]) {
                const messageIndex = messages.findIndex(
                    ({ _id }) => _id.toString() === historyMap[linkmanId],
                );
                result[linkmanId] = {
                    messages: messages.slice(0, 15).reverse(),
                    unread: messageIndex === -1 ? 100 : messageIndex,
                };
            } else {
                result[linkmanId] = {
                    messages: messages.reverse(),
                    unread: 0,
                };
            }
            return result;
        },
        {},
    );

    return responseData;
}

/**
 * 获取联系人的历史消息
 * @param ctx Context
 */
export async function syncLinkmanMessages(
    ctx: Context<{
        linkmanId: string;
        since: string;
        until?: string;
        cursor?: { time: string; id: string };
    }>,
) {
    const { linkmanId, since, until, cursor } = ctx.data;
    await getLinkmanAccess(ctx.socket.user, linkmanId);
    const start = new Date(since);
    const end = until ? new Date(until) : new Date();
    assert(Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()), '无效的同步时间');
    assert(start <= end && end.getTime() <= Date.now() + 1000, '无效的同步范围');
    const query: any = { to: linkmanId, createTime: { $gte: start, $lte: end } };
    if (cursor) {
        const time = new Date(cursor.time);
        assert(isValid(cursor.id) && Number.isFinite(time.getTime()), '无效的同步游标');
        assert(time >= start && time <= end, '同步游标超出范围');
        query.$or = [
            { createTime: { $gt: time } },
            { createTime: time, _id: { $gt: cursor.id } },
        ];
    }
    const found = await Message.find(query, {
        type: 1, content: 1, from: 1, createTime: 1, deleted: 1,
    }, { sort: { createTime: 1, _id: 1 }, limit: 101 }).populate('from', {
        username: 1, avatar: 1, tag: 1, tagStyle: 1,
    });
    const messages = found.slice(0, 100);
    const last = messages[messages.length - 1];
    await handleInviteV2Messages(messages);
    return {
        messages,
        until: end.toISOString(),
        next: found.length > 100 && last
            ? { time: last.createTime.toISOString(), id: last._id.toString() }
            : null,
    };
}

export async function getLinkmanHistoryMessages(
    ctx: Context<{ linkmanId: string; existCount: number }>,
) {
    const { linkmanId, existCount } = ctx.data;
    assert(Number.isInteger(existCount) && existCount >= 0, '无效的历史消息位置');
    await getLinkmanAccess(ctx.socket.user, linkmanId);

    const messages = await Message.find(
        { to: linkmanId },
        {
            type: 1,
            content: 1,
            from: 1,
            createTime: 1,
            deleted: 1,
        },
        {
            sort: { createTime: -1 },
            skip: existCount,
            limit: EachFetchMessagesCount,
        },
    ).populate('from', {
        username: 1,
        avatar: 1,
        tag: 1,
        tagStyle: 1,
    });
    await handleInviteV2Messages(messages);
    const result = messages.reverse();
    return result;
}

/**
 * 获取默认群组的历史消息
 * @param ctx Context
 */
export async function getDefaultGroupHistoryMessages(
    ctx: Context<{ existCount: number }>,
) {
    const { existCount } = ctx.data;
    assert(Number.isInteger(existCount) && existCount >= 0, '无效的历史消息位置');

    const group = await Group.findOne({ isDefault: true });
    if (!group) {
        throw new AssertionError({ message: '默认群组不存在' });
    }
    await getLinkmanAccess(ctx.socket.user, group._id.toString());
    const messages = await Message.find(
        { to: group._id },
        {
            type: 1,
            content: 1,
            from: 1,
            createTime: 1,
            deleted: 1,
        },
        {
            sort: { createTime: -1 },
            skip: existCount,
            limit: EachFetchMessagesCount,
        },
    ).populate('from', {
        username: 1,
        avatar: 1,
        tag: 1,
        tagStyle: 1,
    });
    await handleInviteV2Messages(messages);
    const result = messages.reverse();
    return result;
}

/**
 * 删除消息, 需要管理员权限
 */
export async function deleteMessage(ctx: Context<{ messageId: string }>) {
    assert(
        !client.disableDeleteMessage || ctx.socket.isAdmin,
        '已禁止撤回消息',
    );

    const { messageId } = ctx.data;
    assert(messageId, 'messageId不能为空');

    const message = await Message.findOne({ _id: messageId });
    if (!message) {
        throw new AssertionError({ message: '消息不存在' });
    }
    assert(
        ctx.socket.isAdmin ||
            message.from.toString() === ctx.socket.user.toString(),
        '只能撤回本人的消息',
    );

    if (ctx.socket.isAdmin && !message.bridgeKey) {
        await Message.deleteOne({ _id: messageId });
    } else {
        // Retain all retry keys even for admin deletion. Clearing content removes
        // the payload while the unique key prevents concurrent retries resurrecting it.
        if (ctx.socket.isAdmin) message.content = '';
        message.deleted = true;
        await message.save();
    }

    /**
     * 广播删除消息通知, 区分群消息和私聊消息
     */
    const messageName = 'deleteMessage';
    const messageData = {
        linkmanId: message.to.toString(),
        messageId,
        isAdmin: ctx.socket.isAdmin,
    };
    if (isValid(message.to)) {
        // 群消息
        ctx.socket.emit(message.to.toString(), messageName, messageData);
    } else {
        // 私聊消息
        const targetUserId = message.to.replace(ctx.socket.user.toString(), '');
        const targetSockets = await Socket.find({ user: targetUserId });
        const targetSocketIdList =
            targetSockets?.map((socket) => socket.id) || [];
        if (targetSocketIdList) {
            ctx.socket.emit(targetSocketIdList, messageName, messageData);
        }

        const selfSockets = await Socket.find({ user: ctx.socket.user });
        const selfSocketIdList = selfSockets?.map((socket) => socket.id) || [];
        if (selfSocketIdList) {
            ctx.socket.emit(
                selfSocketIdList.filter(
                    (socketId) => socketId !== ctx.socket.id,
                ),
                messageName,
                messageData,
            );
        }
    }

    return {
        msg: 'ok',
    };
}
