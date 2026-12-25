import { randomInt } from 'crypto';
import User, { UserDocument } from './models/user';

// The unique index arbitrates concurrent registrations and startup migrations.
// Only retry a duplicate in this index. A duplicate username must still fail.
async function withUid<T>(write: (uid: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 12; attempt += 1) {
        try {
            return await write(String(randomInt(10000000, 100000000)));
        } catch (err) {
            const e = err as { code?: number; keyPattern?: { uid?: number }; message?: string };
            if (e.code !== 11000 || !(e.keyPattern?.uid || /index: uid_1\b/.test(e.message || ''))) throw err;
        }
    }
    throw new Error('分配 UID 失败，请稍后重试');
}

export function createAccount(data: UserDocument) {
    return withUid((uid) => User.create({ ...data, uid } as UserDocument));
}

export async function backfillAccountUids() {
    await User.init();
    const missing = { uid: { $exists: false } };
    const cursor = User.find(missing, { _id: 1 }).lean().cursor();
    await cursor.eachAsync(async ({ _id }) => {
        await withUid((uid) => User.updateOne({ _id, ...missing }, { $set: { uid } }).exec());
    }, { parallel: 8 });
}
