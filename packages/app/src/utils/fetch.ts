import Toast from '../components/Toast';
import socket, { retryUserId } from '../socket';

export default function fetch<T = any>(
    event: string,
    data: any = {},
    { toast = true, sender = '' } = {},
): Promise<[string | null, T | null]> {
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
                    Toast.danger(res);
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
