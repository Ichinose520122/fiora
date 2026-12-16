import assert from 'assert';
import {
    expireSocketSession,
    expireUserSessions,
    validateSocketSession,
    SESSION_EXPIRED,
} from '../utils/socketSession';
import logger from '@fiora/utils/logger';
import { getSocketIp } from '@fiora/utils/socket';
import config from '@fiora/config/server';
import { Socket } from 'socket.io';

type RegisterRoutesOptions = {
    onUserChange?: (userId: string) => void;
};

function defaultCallback() {
    logger.error('Server Error: emit event with callback');
}

export default function registerRoutes(
    socket: Socket,
    routes: Routes,
    { onUserChange }: RegisterRoutesOptions = {},
) {
    return async ([event, data, cb = defaultCallback]: MiddlewareArgs) => {
        if (socket.data.sessionExpired) {
            cb(SESSION_EXPIRED);
            return;
        }
        const authenticating = ['register', 'login', 'loginByToken'].includes(
            event,
        );
        if (
            authenticating &&
            (socket.data.authenticating || socket.data.user)
        ) {
            cb('当前连接正在登录或已经登录，请重新连接后切换账号');
            return;
        }
        const route = routes[event];
        if (route) {
            try {
                if (authenticating) socket.data.authenticating = true;
                const previousUserId = socket.data.user;
                const ctx: Context<any> = {
                    data,
                    socket: {
                        id: socket.id,
                        ip: getSocketIp(socket, config.trustProxyHeaders),
                        get user() {
                            return socket.data.user;
                        },
                        set user(newUserId: string) {
                            socket.data.user = newUserId;
                        },
                        get temporaryGroup() {
                            return socket.data.temporaryGroup;
                        },
                        set temporaryGroup(group: string | undefined) {
                            socket.data.temporaryGroup = group;
                        },
                        get tokenVersion() {
                            return socket.data.tokenVersion;
                        },
                        set tokenVersion(version: number) {
                            socket.data.tokenVersion = version;
                        },
                        invalidateSessions: (userId) =>
                            expireUserSessions(socket, userId),
                        get isAdmin() {
                            return socket.data.isAdmin;
                        },
                        set isAdmin(value: boolean) {
                            socket.data.isAdmin = value;
                        },
                        join: socket.join.bind(socket),
                        leave: socket.leave.bind(socket),
                        emit: (target, _event, _data) => {
                            socket.to(target).emit(_event, _data);
                        },
                    },
                };
                const before = Date.now();
                const res = await route(ctx);
                // A password change or approval can race a login in progress.
                if (authenticating && typeof res !== 'string') {
                    try {
                        if (!(await validateSocketSession(socket))) {
                            // An approval may also have changed the room during auto-login.
                            // Let the transport reconnect with the saved token in that case.
                            if (event !== 'loginByToken') cb(SESSION_EXPIRED);
                            return;
                        }
                    } catch (error) {
                        expireSocketSession(socket);
                        throw error;
                    }
                    socket.emit('messageRetryReady', socket.data.user);
                }
                if (
                    socket.data.user &&
                    socket.data.user !== previousUserId &&
                    onUserChange
                ) {
                    onUserChange(socket.data.user);
                }
                const after = Date.now();
                logger.info(
                    `[${event}]`,
                    after - before,
                    ctx.socket.id,
                    ctx.socket.user || 'null',
                    typeof res === 'string' ? res : 'null',
                );
                cb(res);
            } catch (err) {
                if (err instanceof assert.AssertionError) {
                    cb(err.message);
                } else {
                    logger.error(`[${event}]`, err.message);
                    cb(`Server Error: ${err.message}`);
                }
            } finally {
                if (authenticating) socket.data.authenticating = false;
            }
        } else {
            cb(`Server Error: event [${event}] not exists`);
        }
    };
}
