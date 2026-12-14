import assert from 'assert';
import logger from '@fiora/utils/logger';
import { getSocketIp } from '@fiora/utils/socket';
import config from '@fiora/config/server';
import { Socket } from 'socket.io';
import { expireSocketSession, expireUserSessions, SESSION_EXPIRED, validateSocketSession } from '../utils/socketSession';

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
        const authenticating = ['register', 'login', 'loginByToken'].includes(event);
        if ((authenticating && socket.data.authenticating) || (event === 'register' && socket.data.user)) {
            cb('当前连接正在登录或已经登录');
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
                        get tokenVersion() {
                            return socket.data.tokenVersion;
                        },
                        set tokenVersion(value: number) {
                            socket.data.tokenVersion = value;
                        },
                        invalidateSessions: (userId) => expireUserSessions(socket, userId),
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
                // Close the race between an in-flight login and a password reset.
                if (authenticating && typeof res !== 'string') {
                    try {
                        if (!(await validateSocketSession(socket)) ||
                            Boolean(res?.isTemporary) !== Boolean(socket.data.temporaryGroup)) {
                            if (!socket.data.sessionExpired) expireSocketSession(socket);
                            cb(SESSION_EXPIRED);
                            return;
                        }
                    } catch (error) {
                        expireSocketSession(socket);
                        throw error;
                    }
                }
                if (
                    socket.data.user &&
                    socket.data.user !== previousUserId &&
                    onUserChange
                ) {
                    onUserChange(socket.data.user);
                }
                const after = Date.now();
                (event === 'uploadChunk' ? logger.debug.bind(logger) : logger.info.bind(logger))(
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
