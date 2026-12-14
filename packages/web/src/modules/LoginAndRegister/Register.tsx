import React, { useState } from 'react';
import platform from 'platform';
import { useDispatch } from 'react-redux';

import getFriendId from '@fiora/utils/getFriendId';
import convertMessage from '@fiora/utils/convertMessage';
import Style from './LoginRegister.less';
import Input from '../../components/Input';
import useAction from '../../hooks/useAction';
import { register, getLinkmansLastMessagesV2 } from '../../service';
import { initOSS } from '../../utils/uploadFile';
import { Message } from '../../state/reducer';
import { ActionTypes } from '../../state/action';

/** 注册正式或临时账号 */
function Register() {
    const action = useAction();
    const dispatch = useDispatch();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [inviteCode, setInviteCode] = useState('');

    async function handleRegister() {
        const user = await register(
            username.trim(),
            password.trim(),
            inviteCode.trim(),
            platform.os?.family,
            platform.name,
            platform.description,
        );
        if (user) {
            action.setUser(user);
            action.toggleLoginRegisterDialog(false);
            window.localStorage.setItem('token', user.token);
            await initOSS();

            const linkmanIds = [
                ...user.groups.map((group: any) => group._id),
                ...user.friends.map((friend: any) =>
                    getFriendId(friend.from, friend.to._id),
                ),
            ];
            const linkmanMessages = await getLinkmansLastMessagesV2(linkmanIds, true);
            if (!linkmanMessages) return;
            Object.values(linkmanMessages).forEach(
                // @ts-ignore
                ({ messages }: { messages: Message[] }) => {
                    messages.forEach(convertMessage);
                },
            );
            dispatch({
                type: ActionTypes.SetLinkmansLastMessages,
                payload: linkmanMessages,
            });
        }
    }

    return (
        <div className={`${Style.loginRegister} ${Style.register}`}>
            <h2 className={Style.heading}>加入小洛克休息室</h2>
            <p className={Style.description}>留空邀请码会先进入临时组，管理员认证后即可加入休息室。</p>
            <h3 className={Style.title}>洛克王国 ID</h3>
            <Input
                className={Style.input}
                value={username}
                onChange={setUsername}
                onEnter={handleRegister}
            />
            <h3 className={Style.title}>学号</h3>
            <Input
                className={Style.input}
                type="password"
                value={password}
                onChange={setPassword}
                onEnter={handleRegister}
            />
            <h3 className={Style.title}>邀请码（选填）</h3>
            <Input
                className={Style.input}
                type="password"
                value={inviteCode}
                onChange={setInviteCode}
                onEnter={handleRegister}
            />
            <button
                className={Style.button}
                onClick={handleRegister}
                type="button"
            >
                {inviteCode.trim() ? '注册并进入休息室' : '注册并进入临时组'}
            </button>
        </div>
    );
}

export default Register;
