import assert from 'assert';
import User from '@fiora/database/mongoose/models/user';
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
                        invalidateSessions(userId) {
                            // Closing the transport lets Socket.IO reconnect with the saved token.
                            socket.nsp.sockets.forEach((peer) => {
                                if (peer.data.user === userId)
                                    peer.conn.close();
                            });
                        },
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
                // Approval may have finished before this connection was associated with the user.
                if (
                    authenticating &&
                    socket.data.temporaryGroup &&
                    !(await User.exists({
                        _id: socket.data.user,
                        temporaryGroup: socket.data.temporaryGroup,
                    }))
                ) {
                    socket.conn.close();
                    return;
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
