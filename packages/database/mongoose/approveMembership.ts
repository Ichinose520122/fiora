import assert from 'assert';
import Group from './models/group';
import User from './models/user';

/** Called after an administrator has authorized the transition. */
export default async function approveMembership(userId: string) {
    const target = await User.findById(userId, { temporaryGroup: 1 }).lean();
    assert(target?.temporaryGroup, '账号不存在或已通过认证');
    const group = await Group.findOne({ isDefault: true }, { _id: 1 }).lean();
    assert(
        group && String(group._id) !== String(target.temporaryGroup),
        '默认群组配置异常',
    );

    // A standalone MongoDB does not support multi-document transactions. The
    // account stays restricted until both repeatable membership writes succeed.
    const enrolled = await Group.updateOne(
        { _id: group._id, isDefault: true },
        { $addToSet: { members: userId } },
    );
    assert(enrolled.n === 1, '默认群组不存在');
    const removed = await Group.updateOne(
        { _id: target.temporaryGroup, isTemporary: true },
        { $pull: { members: userId } },
    );
    assert(removed.n === 1, '临时组不存在，请检查群组配置');
    const approved = await User.findOneAndUpdate(
        { _id: userId, temporaryGroup: target.temporaryGroup },
        { $unset: { temporaryGroup: 1 } },
    );
    assert(approved, '该账号已通过认证');
}
