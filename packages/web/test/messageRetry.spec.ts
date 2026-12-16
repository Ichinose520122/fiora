import fetchWeb from '../src/utils/fetch';
import fetchApp from '../../app/src/utils/fetch';

jest.mock('../src/components/Message', () => ({ error: jest.fn() }));
jest.mock('../../app/src/components/Toast', () => ({ danger: jest.fn() }));
jest.mock('../src/socket', () => ({
    __esModule: true,
    retryUserId: '',
    default: {},
}));
jest.mock('../../app/src/socket', () => ({
    __esModule: true,
    retryUserId: '',
    default: {},
}));

const cases = [
    {
        name: 'web',
        fetch: fetchWeb,
        session: jest.requireMock('../src/socket'),
    },
    {
        name: 'app',
        fetch: fetchApp,
        session: jest.requireMock('../../app/src/socket'),
    },
];

cases.forEach(({ name, fetch, session }) => {
    describe(name + ' retry receipts', () => {
        const data = { requestId: 'client_sequence_123' };
        const send = () => fetch('sendMessage', data, { sender: 'one' });
        const socket = session.default;

        beforeEach(() => {
            jest.useFakeTimers();
            session.retryUserId = 'one';
            Object.assign(socket, {
                connected: true,
                emit: jest.fn(),
                on: jest.fn(),
                off: jest.fn(),
            });
        });
        afterEach(() => jest.useRealTimers());

        it('retries once with the same key, then accepts only the first acknowledgement', async () => {
            const response = send();
            jest.advanceTimersByTime(10000);
            expect(socket.emit).toHaveBeenCalledTimes(2);
            expect(socket.emit.mock.calls[1][1]).toBe(data);
            socket.emit.mock.calls[1][2]({ _id: 'saved' });
            socket.emit.mock.calls[0][2]('late');
            await expect(response).resolves.toEqual([null, { _id: 'saved' }]);
            expect(jest.getTimerCount()).toBe(0);
        });

        it('does not resend after an account switch', async () => {
            const response = send();
            session.retryUserId = 'other';
            socket.on.mock.calls[0][1]();
            expect((await response)[0]).toContain('账号已切换');
            expect(socket.emit).toHaveBeenCalledTimes(1);
        });

        it('waits for authentication if disconnected and never retries a rejected send', async () => {
            const response = send();
            socket.connected = false;
            jest.advanceTimersByTime(11000);
            expect(socket.emit).toHaveBeenCalledTimes(1);
            socket.connected = true;
            socket.on.mock.calls[0][1]();
            socket.emit.mock.calls[1][2]('禁言');
            await expect(response).resolves.toEqual(['禁言', null]);
            jest.advanceTimersByTime(30000);
            expect(socket.emit).toHaveBeenCalledTimes(2);
        });

        it('times out without retry on older servers', async () => {
            session.retryUserId = '';
            const response = send();
            jest.advanceTimersByTime(30000);
            expect((await response)[0]).toContain('未确认');
            expect(socket.emit).toHaveBeenCalledTimes(1);
        });
    });
});
