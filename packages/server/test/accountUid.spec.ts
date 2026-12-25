/** @jest-environment node */
import User from '@fiora/database/mongoose/models/user';
import { backfillAccountUids, createAccount } from '@fiora/database/mongoose/accountUid';

jest.mock('@fiora/database/mongoose/models/user', () => ({
    init: jest.fn(), create: jest.fn(), find: jest.fn(), updateOne: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

test('allocation retries UID collisions but preserves other unique errors', async () => {
    const create = User.create as jest.Mock;
    create.mockRejectedValueOnce({ code: 11000, keyPattern: { uid: 1 } })
        .mockImplementationOnce(async data => data);
    const result = await createAccount({ username: 'account' } as any);
    expect(result.uid).toMatch(/^[1-9]\d{7}$/);
    expect(create).toHaveBeenCalledTimes(2);
    const error = { code: 11000, keyPattern: { username: 1 } };
    create.mockRejectedValueOnce(error);
    await expect(createAccount({ username: 'account' } as any)).rejects.toBe(error);
    expect(create).toHaveBeenCalledTimes(3);
});

test('migration waits for indexes, retries collisions and never overwrites a concurrently assigned UID', async () => {
    const missing = { uid: { $exists: false } };
    const records = [{ _id: 'old' }, { _id: 'race' }];
    const values = new Map([['race', '87654321']]);
    (User.find as jest.Mock).mockImplementation(query => {
        expect(User.init).toHaveBeenCalled();
        expect(query).toEqual(missing);
        return { lean: () => ({ cursor: () => ({ eachAsync: async (fn: any) => {
            for (const row of records) await fn(row);
        } }) }) };
    });
    (User.updateOne as jest.Mock).mockReturnValueOnce({ exec: async () => {
        throw Object.assign(new Error('duplicate key index: uid_1 dup key'), { code: 11000 });
    } }).mockImplementation((filter, update) => ({ exec: async () => {
        expect(filter).toEqual({ _id: filter._id, ...missing });
        if (!values.has(filter._id)) values.set(filter._id, update.$set.uid);
    } }));
    await backfillAccountUids();
    expect(values.get('old')).toMatch(/^[1-9]\d{7}$/);
    expect(values.get('race')).toBe('87654321');
    expect(User.updateOne).toHaveBeenCalledTimes(3);
});
