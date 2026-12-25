import React, { useState } from 'react';
import platform from 'platform';
import { useDispatch } from 'react-redux';

import getFriendId from '@fiora/utils/getFriendId';
import convertMessage from '@fiora/utils/convertMessage';
import Input from '../../components/Input';
import useAction from '../../hooks/useAction';

import Style from './LoginRegister.less';
import { login, getLinkmansLastMessagesV2 } from '../../service';
import { initOSS } from '../../utils/uploadFile';
import { Message } from '../../state/reducer';
import { ActionTypes } from '../../state/action';

/** 洛克王国账号登录 */
function Login() {
    const action = useAction();
    const dispatch = useDispatch();
    const [byUid, setByUid] = useState(false);
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');

    async function handleLogin() {
        const user = await login(
            username.trim(),
            password.trim(),
            platform.os?.family,
            platform.name,
            platform.description,
            byUid,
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
        <div className={Style.loginRegister}>
            <h2 className={Style.heading}>欢迎回到小洛克休息室</h2>
            <p className={Style.description}>没有邀请码也可以注册临时账号</p>
            <div className={Style.loginMode}>
                <h3 className={Style.title}>{byUid ? '8 位数字 UID' : '洛克王国 ID'}</h3>
                <button type="button" onClick={() => { setByUid(!byUid); setUsername(''); }}>
                    {byUid ? '用用户名登录' : '用 UID 登录'}
                </button>
            </div>
            <Input
                className={Style.input}
                value={username}
                onChange={setUsername}
                onEnter={handleLogin}
            />
            <h3 className={Style.title}>学号</h3>
            <Input
                className={Style.input}
                type="password"
                value={password}
                onChange={setPassword}
                onEnter={handleLogin}
            />
            <button
                className={Style.button}
                onClick={handleLogin}
                type="button"
            >
                进入休息室
            </button>
        </div>
    );
}

export default Login;
