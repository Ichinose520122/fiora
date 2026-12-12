import imageUpload from './middlewares/imageUpload';
import Koa from 'koa';
import koaSend from 'koa-send';
import koaStatic from 'koa-static';
import path from 'path';
import http from 'http';
import { Server } from 'socket.io';

import logger from '@fiora/utils/logger';
import { staticCacheControl } from '@fiora/utils/browserCache';
import config from '@fiora/config/server';
import { getSocketIp } from '@fiora/utils/socket';
import SocketModel, {
    SocketDocument,
} from '@fiora/database/mongoose/models/socket';
import { mongoose } from '@fiora/database/mongoose/initMongoDB';
import { isRedisReady } from '@fiora/database/redis/initRedis';

import seal from './middlewares/seal';
import frequency from './middlewares/frequency';
import isLogin from './middlewares/isLogin';
import isAdmin from './middlewares/isAdmin';

import * as uploadRoutes from './routes/upload';
import * as userRoutes from './routes/user';
import * as adminUserRoutes from './routes/adminUsers';
import * as groupRoutes from './routes/group';
import * as messageRoutes from './routes/message';
import uiCipherRoutes from './routes/uiCipher';
import * as systemRoutes from './routes/system';
import * as notificationRoutes from './routes/notification';
import * as historyRoutes from './routes/history';
import * as musicRoutes from './routes/music';
import * as musicAccountRoutes from './routes/musicAccount';
import * as pixivAccountRoutes from './routes/pixivAccount';
import * as watchRoutes from './routes/watch';
import * as botRoutes from './routes/bot';
import botHttp from './bot/http';
import { installBotGateway } from './bot/gateway';
import watchChat from './watch/chat';
import { installMusic } from './music/service';
import musicFiles from './music/files';
import registerRoutes from './middlewares/registerRoutes';
import ensureQQExpressionCache, {
    qqExpressionCacheRoot,
} from './utils/qqExpressionCache';

const app = new Koa();
app.proxy = true;

const httpServer = http.createServer(app.callback());
const io = new Server(httpServer, {
    cors: {
        origin: config.allowOrigin || '*',
        credentials: true,
    },

    maxHttpBufferSize: config.maxHttpBufferSize,
    pingTimeout: 120000,
    pingInterval: 30000,
});

app.use(watchChat(io));
app.use(botHttp(io));
installBotGateway(httpServer, io);
app.use(async (ctx, next) => {
    if (ctx.path !== '/readyz') return next();
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
        ctx.set('Allow', 'GET, HEAD');
        ctx.status = 405;
        return;
    }
    // Use the drivers' existing connection state so probes issue no extra queries.
    const ok = mongoose.connection.readyState === 1 && isRedisReady();
    ctx.set('Cache-Control', 'no-store');
    ctx.status = ok ? 200 : 503;
    ctx.body = { ok };
});
// Wait for the complete local QQ expression cache before publishing its manifest.
app.use(async (ctx, next) => {
    if (ctx.path !== '/QQExpression/_index.json') {
        await next();
        return;
    }

    try {
        await ensureQQExpressionCache();
        await koaSend(ctx, '_index.json', {
            root: qqExpressionCacheRoot,
            maxage: 1000 * 60 * 60 * 24 * 7,
            gzip: true,
        });
    } catch (error) {
        logger.error('[QQExpressionCache]', (error as Error).message);
        ctx.status = 503;
        ctx.body = { message: 'QQ 表情缓存暂时不可用' };
    }
});

app.use(musicFiles);
app.use(imageUpload);

// serve index.html
app.use(async (ctx, next) => {
    if (
        /\/invite\/group\/[\w\d]+/.test(ctx.request.url) ||
        !/(\.)|(\/invite\/group\/[\w\d]+)/.test(ctx.request.url)
    ) {
        ctx.set('Cache-Control', 'no-cache');
        await koaSend(ctx, 'index.html', {
            root: path.join(__dirname, '../public'),
            maxage: 0,
            gzip: true,
        });
    } else {
        await next();
    }
});

// serve public static files
app.use(
    koaStatic(path.join(__dirname, '../public'), {
        maxAge: 1000 * 60 * 60 * 24 * 7,
        gzip: true,
        setHeaders: (res, filePath) => {
            const relativePath = path
                .relative(path.join(__dirname, '../public'), filePath)
                .split(path.sep).join('/');
            const directory = relativePath.split('/')[0];
            const cacheControl = staticCacheControl(relativePath);
            if (cacheControl) res.setHeader('Cache-Control', cacheControl);
            const uploadDirectories = [
                'Avatar', 'BackgroundImage', 'FileMessage', 'GroupAvatar', 'ImageMessage',
            ];
            if (uploadDirectories.includes(directory)) {
                res.setHeader('X-Content-Type-Options', 'nosniff');
                res.setHeader(
                    'Content-Security-Policy',
                    "sandbox; default-src 'none'",
                );
                if (
                    directory === 'FileMessage' ||
                    !/\.(png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(filePath)
                ) {
                    res.setHeader('Content-Disposition', 'attachment');
                }
            }
        },
    }),
);

const routes = {
    ...userRoutes,
    ...adminUserRoutes,
    ...uploadRoutes,
    ...groupRoutes,
    ...messageRoutes,
    ...systemRoutes,
    ...uiCipherRoutes(io),
    ...notificationRoutes,
    ...historyRoutes,
    ...musicRoutes,
    ...musicAccountRoutes,
    ...pixivAccountRoutes,
    ...watchRoutes,
    ...botRoutes,
} as unknown as Routes;
Object.keys(routes).forEach((key) => {
    if (key.startsWith('_')) {
        routes[key] = null;
    }
});

io.on('connection', async (socket) => {
    const ip = getSocketIp(socket, config.trustProxyHeaders);
    logger.trace(`connection ${socket.id} ${ip}`);
    const socketRecord = SocketModel.create({
        id: socket.id,
        ip,
    } as SocketDocument).catch((error) => {
        logger.error('[SocketInit]', error.message);
        return null;
    });

    // Install handlers synchronously: clients can send login as soon as connected.
    socket.use(async ([, , cb], next) => {
        const record = await socketRecord;
        if (!record) {
            if (typeof cb === 'function') {
                cb('Server Error: connection initialization failed');
            }
            return;
        }
        if (socket.connected) {
            next();
        }
    });

    socket.on('disconnect', async () => {
        logger.trace(`disconnect ${socket.id}`);
        await socketRecord;
        const disconnectedSocket = await SocketModel.findOneAndDelete({
            id: socket.id,
        });
        if (disconnectedSocket?.user) {
            userRoutes._invalidateUserOnlineStatusCache(
                disconnectedSocket.user.toString(),
            );
            groupRoutes._invalidateGroupOnlineMembersCache();
        }
    });

    socket.use(seal(socket));
    socket.use(isLogin(socket));
    socket.use(isAdmin(socket));
    socket.use(frequency(socket));
    socket.use(
        registerRoutes(socket, routes, {
            onUserChange: (userId) => {
                userRoutes._invalidateUserOnlineStatusCache(userId);
                groupRoutes._invalidateGroupOnlineMembersCache();
            },
        }),
    );
});

installMusic(io);

export default httpServer;
