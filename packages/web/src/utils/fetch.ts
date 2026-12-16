import Message from '../components/Message';
import socket, { retryUserId } from '../socket';

import { SEAL_TEXT, SEAL_USER_TIMEOUT } from '../../../utils/const';

/** 用户是否被封禁 */
let isSeal = false;

export default function fetch<T = any>(
    event: string,
    data = {},
    { toast = true, sender = '' } = {},
): Promise<[string | null, T | null]> {
    if (isSeal) {
        Message.error(SEAL_TEXT);
        return Promise.resolve([SEAL_TEXT, null]);
    }
    return new Promise((resolve) => {
        let done = false;
        let retry: ReturnType<typeof setTimeout>;
        let deadline: ReturnType<typeof setTimeout>;
        const canRetry =
            event === 'sendMessage' && sender && sender === retryUserId;

        function resend() {
            if (done || !socket.connected || !retryUserId) return;
            if (retryUserId !== sender) {
                finish('账号已切换，已取消重试');
                return;
            }
            clearTimeout(retry);
            socket.off('messageRetryReady', resend);
            socket.emit(event, data, finish);
        }

        function finish(res: any) {
            if (done) return;
            done = true;
            if (event === 'sendMessage') {
                clearTimeout(deadline);
                if (canRetry) {
                    clearTimeout(retry);
                    socket.off('messageRetryReady', resend);
                }
            }
            if (typeof res === 'string') {
                if (toast) {
                    Message.error(res);
                }
                /**
                 * 服务端返回封禁状态后, 本地存储该状态
                 * 用户再触发接口请求时, 直接拒绝
                 */
                if (res === SEAL_TEXT) {
                    isSeal = true;
                    // 用户封禁和ip封禁时效不同, 这里用的短时间
                    setTimeout(() => {
                        isSeal = false;
                    }, SEAL_USER_TIMEOUT);
                }
                resolve([res, null]);
            } else {
                resolve([null, res]);
            }
        }

        if (event === 'sendMessage') {
            if (!socket.connected || (retryUserId && sender !== retryUserId)) {
                finish('连接已变更，请重新发送');
                return;
            }
            deadline = setTimeout(
                () => finish('消息未确认，请先检查聊天记录'),
                30000,
            );
            if (canRetry) {
                retry = setTimeout(resend, 10000);
                socket.on('messageRetryReady', resend);
            }
        }
        socket.emit(event, data, finish);
    });
}
