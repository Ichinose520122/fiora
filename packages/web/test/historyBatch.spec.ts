/** @jest-environment jsdom */
import fetch from '../src/utils/fetch';
import { getLinkmansLastMessagesV2 } from '../src/service';

jest.mock('../src/utils/fetch', () => jest.fn());
const request = fetch as jest.Mock;

beforeEach(() => { request.mockReset(); });

test.each([0, 100, 101, 201])('loads all %i conversations in bounded batches', async (count) => {
    const ids = Array.from({ length: count }, (_, i) => String(i));
    request.mockImplementation(async (_event, { linkmans }) => [
        null, linkmans.reduce((batch: Record<string, any>, id: string) => {
            batch[id] = { unread: 0, messages: [] };
            return batch;
        }, {}),
    ]);
    const result = await getLinkmansLastMessagesV2(ids, true);
    expect(Object.keys(result!)).toEqual(ids);
    expect(request).toHaveBeenCalledTimes(Math.ceil(count / 100));
    request.mock.calls.forEach(([event, { linkmans }, options], index) => {
        expect(event).toBe('getLinkmansLastMessagesV2');
        expect(linkmans).toEqual(ids.slice(index * 100, (index + 1) * 100));
        expect(options.toast).toBe(true);
    });
});

test('discards partial results when a later batch fails', async () => {
    request.mockResolvedValueOnce([null, { first: { messages: [] } }])
        .mockResolvedValueOnce(['连接已断开', null]);
    const ids = Array.from({ length: 101 }, (_, i) => String(i));
    expect(await getLinkmansLastMessagesV2(ids)).toBeNull();
});

test('discards an old account response after logout', async () => {
    window.localStorage.setItem('token', 'old');
    request.mockImplementation(async () => {
        window.localStorage.removeItem('token');
        return [null, { first: { messages: [] } }];
    });
    expect(await getLinkmansLastMessagesV2(['first'])).toBeNull();
});
