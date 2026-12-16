import { Socket } from 'socket.io';

export const PLEASE_LOGIN = '请登录后再试';

const personalEvents = new Set([
    'setNotificationToken',
    'changeAvatar',
    'changeUsername',
    'changePassword',
    'searchExpression',
    'uploadFile',
    'getSTS',
    'deleteMessage',
]);

function allowedWhilePending(group: string, event: string, data: any) {
    switch (event) {
        case 'sendMessage':
            return (
                data?.to === group &&
                ['text', 'image', 'file', 'code'].includes(data.type)
            );
        case 'getLinkmansLastMessages':
        case 'getLinkmansLastMessagesV2':
            return (
                Array.isArray(data?.linkmans) &&
                data.linkmans.every((id: unknown) => id === group)
            );
        case 'getLinkmanHistoryMessages':
        case 'updateHistory':
            return data?.linkmanId === group;
        case 'getGroupBasicInfo':
        case 'getGroupOnlineMembers':
        case 'getGroupOnlineMembersV2':
            return data?.groupId === group;
        default:
            return personalEvents.has(event);
    }
}

/**
 * 拦截未登录用户请求需要登录态的接口
 */
export default function isLogin(socket: Socket) {
    const noRequireLoginEvent = new Set(['register', 'login', 'loginByToken']);
    return async ([event, data, cb]: MiddlewareArgs, next: MiddlewareNext) => {
        if (!noRequireLoginEvent.has(event) && !socket.data.user) {
            cb(PLEASE_LOGIN);
        } else if (
            socket.data.temporaryGroup &&
            !allowedWhilePending(socket.data.temporaryGroup, event, data)
        ) {
            cb('临时用户只能在临时组交流，请等待管理员认证');
        } else {
            next();
        }
    };
}
