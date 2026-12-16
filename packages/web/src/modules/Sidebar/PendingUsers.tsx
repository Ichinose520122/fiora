import React, { useEffect, useState } from 'react';
import fetch from '../../utils/fetch';
import Button from '../../components/Button';
import Input from '../../components/Input';
import Message from '../../components/Message';
import Style from './Admin.less';
import Common from './Common.less';

type PendingUser = {
    _id: string;
    username: string;
    createTime: string;
};

type PendingPage = {
    users: PendingUser[];
    page: number;
    pages: number;
    total: number;
};

export default function PendingUsers() {
    const [result, setResult] = useState<PendingPage>();
    const [keyword, setKeyword] = useState('');
    const [busy, setBusy] = useState(false);

    async function refresh(page: number) {
        const [, data] = await fetch<PendingPage>('getPendingUsers', {
            page,
            keyword,
        });
        if (data) setResult(data);
        setBusy(false);
    }

    async function load(page = 1) {
        if (busy) return;
        setBusy(true);
        await refresh(page);
    }

    async function approve(user: PendingUser) {
        if (busy) return;
        if (
            !window.confirm(
                '确认通过「' +
                    user.username +
                    '」的认证？该账号将退出临时组并加入休息室。',
            )
        )
            return;
        setBusy(true);
        const [error] = await fetch('approveTemporaryUser', {
            userId: user._id,
        });
        if (!error) Message.success(user.username + ' 已通过认证');
        await refresh(result?.page || 1);
    }

    useEffect(() => {
        load();
    }, []);

    return (
        <div className={Common.block} aria-busy={busy}>
            <p className={Common.title}>待认证账号 {result?.total}</p>
            <div className={Style.inputBlock}>
                <Input
                    className={Style.input}
                    value={keyword}
                    placeholder="搜索待认证用户名"
                    onChange={setKeyword}
                    onEnter={() => load()}
                />
                <Button className={Style.button} onClick={() => load()}>
                    {busy ? '处理中…' : keyword ? '搜索' : '刷新'}
                </Button>
            </div>
            {result?.total === 0 && <p>没有符合条件的待认证账号</p>}
            {result?.users.map((user) => (
                <div className={Style.pendingRow} key={user._id}>
                    <div>
                        <strong>{user.username}</strong>
                        <p>{new Date(user.createTime).toLocaleString()}</p>
                    </div>
                    <Button
                        className={Style.button}
                        onClick={() => approve(user)}
                    >
                        通过认证
                    </Button>
                </div>
            ))}
            {result && result.pages > 1 && (
                <div className={Style.pendingRow}>
                    {result.page > 1 && (
                        <Button
                            className={Style.button}
                            onClick={() => load(result.page - 1)}
                        >
                            上一页
                        </Button>
                    )}
                    <span>
                        {result.page} / {result.pages}
                    </span>
                    {result.page < result.pages && (
                        <Button
                            className={Style.button}
                            onClick={() => load(result.page + 1)}
                        >
                            下一页
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}
