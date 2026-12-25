import config from '@fiora/config/server';
import getRandomAvatar from '@fiora/utils/getRandomAvatar';
import { doctor } from '@fiora/bin/scripts/doctor';
import logger from '@fiora/utils/logger';
import { backfillAccountUids } from '@fiora/database/mongoose/accountUid';
import initMongoDB from '@fiora/database/mongoose/initMongoDB';
import Socket from '@fiora/database/mongoose/models/socket';
import Group, { GroupDocument } from '@fiora/database/mongoose/models/group';
import app from './app';
import ensureQQExpressionCache from './utils/qqExpressionCache';

const DEFAULT_GROUP_NAME = '休息室';

(async () => {
    if (process.argv.find((argv) => argv === '--doctor')) {
        await doctor();
    }

    await initMongoDB();
    await backfillAccountUids();

    // 判断默认群是否存在, 不存在就创建一个
    const group = await Group.findOne({ isDefault: true });
    if (!group) {
        const defaultGroup = await Group.create({
            name: DEFAULT_GROUP_NAME,
            avatar: getRandomAvatar(),
            isDefault: true,
        } as GroupDocument);

        if (!defaultGroup) {
            logger.error('[defaultGroup]', 'create default group fail');
            return process.exit(1);
        }
    }

    // Never repurpose an existing user-created group with the same display name.
    if (!config.disableRegister && !(await Group.exists({ isTemporary: true }))) {
        let name = '临时组';
        for (let suffix = 2; await Group.exists({ name }); suffix += 1) name = '临时组' + suffix;
        await Group.findOneAndUpdate({ isTemporary: true }, {
            $setOnInsert: { name, avatar: getRandomAvatar(), isTemporary: true, members: [] },
        }, { upsert: true, setDefaultsOnInsert: true });
    }

    app.listen(config.port, async () => {
        await Socket.deleteMany({}); // 删除Socket表所有历史数据
        logger.info(`>>> server listen on http://localhost:${config.port}`);
    });

    // Warm the complete persistent cache in the background after the server starts.
    ensureQQExpressionCache().catch((error) => {
        logger.error('[QQExpressionCache]', (error as Error).message);
    });

    return null;
})();
