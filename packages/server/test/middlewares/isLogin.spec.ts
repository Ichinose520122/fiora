import { Socket } from 'socket.io';
import isLogin, { PLEASE_LOGIN } from '../../src/middlewares/isLogin';
import { getMiddlewareParams } from '../helpers/middleware';

jest.mock('../../src/utils/socketSession', () => ({
    validateSocketSession: async () => true,
}));

describe('server/middlewares/isLogin', () => {
    it('should call service fail when user not login', async () => {
        const socket = {
            id: 'id',
            data: {},
        } as Socket;
        const middleware = isLogin(socket);

        const { args, cb, next } = getMiddlewareParams('sendMessage');

        await middleware(args, next);
        expect(cb).toBeCalledWith(PLEASE_LOGIN);
    });

    it('should call service success when user is login', async () => {
        const socket = {
            id: 'id',
            data: {
                user: 'user',
            },
        } as Socket;
        const middleware = isLogin(socket);

        const { args, next } = getMiddlewareParams('sendMessage');

        await middleware(args, next);
        expect(next).toBeCalled();
    });

    it('should allow login without an existing session', async () => {
        const socket = {
            id: 'id',
            data: {},
        } as Socket;
        const middleware = isLogin(socket);

        const { args, next } = getMiddlewareParams('login');

        await middleware(args, next);
        expect(next).toBeCalled();
    });

    it('should reject guest history access without login', async () => {
        const socket = {
            id: 'id',
            data: {},
        } as Socket;
        const middleware = isLogin(socket);

        const { args, cb, next } = getMiddlewareParams(
            'getDefaultGroupHistoryMessages',
        );

        await middleware(args, next);
        expect(cb).toBeCalledWith(PLEASE_LOGIN);
        expect(next).not.toBeCalled();
    });
});

describe('pending membership', () => {
    const guard = isLogin({
        data: { user: 'visitor', temporaryGroup: 'waiting' },
    } as Socket);
    const denied: Array<[string, object]> = [
        ['joinGroup', { groupId: 'main' }],
        ['createGroup', {}],
        ['leaveGroup', { groupId: 'waiting' }],
        ['addFriend', {}],
        ['guest', {}],
        ['search', {}],
        ['getPendingUsers', {}],
        ['approveTemporaryUser', {}],
        ['getDefaultGroupHistoryMessages', {}],
        ['sendMessage', { to: 'private' }],
        ['sendMessage', { to: 'waiting', type: 'inviteV2' }],
        ['getGroupOnlineMembersV2', { groupId: 'main' }],
        ['getLinkmansLastMessagesV2', { linkmans: ['waiting', 'main'] }],
        ['getLinkmanHistoryMessages', { linkmanId: 'main' }],
        ['updateHistory', { linkmanId: 'main' }],
        ['unknownEvent', {}],
    ];
    it.each(denied)(
        'denies %s outside the waiting room',
        async (event, data) => {
            const { args, cb, next } = getMiddlewareParams(event, data);
            await guard(args, next);
            expect(cb).toHaveBeenCalledWith(
                expect.stringContaining('临时用户'),
            );
            expect(next).not.toHaveBeenCalled();
        },
    );
    const allowed: Array<[string, object]> = [
        ['sendMessage', { to: 'waiting', type: 'text' }],
        ['getLinkmansLastMessagesV2', { linkmans: ['waiting'] }],
        ['getGroupOnlineMembersV2', { groupId: 'waiting' }],
        ['getLinkmanHistoryMessages', { linkmanId: 'waiting' }],
        ['updateHistory', { linkmanId: 'waiting' }],
    ];
    it.each(allowed)('allows %s in the waiting room', async (event, data) => {
        const { args, next } = getMiddlewareParams(event, data);
        await guard(args, next);
        expect(next).toHaveBeenCalled();
    });
});
