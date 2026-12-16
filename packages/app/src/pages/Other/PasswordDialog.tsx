import React, { useState } from 'react';
import { Button, Text, View } from 'native-base';
import Dialog from 'react-native-dialog';
import Toast from '../../components/Toast';
import { changePassword, resetUserPassword } from '../../service';

export default function PasswordDialog({ admin }: { admin: boolean }) {
    const [mode, setMode] = useState<'self' | 'reset' | null>(null);
    const [account, setAccount] = useState('');
    const [password, setPassword] = useState('');
    const [saving, setSaving] = useState(false);
    const reset = mode === 'reset';

    function close() {
        setMode(null);
        setAccount('');
        setPassword('');
    }

    async function submit() {
        if (saving || !mode || (reset && !admin)) return;
        if (!account || !password.trim()) {
            Toast.warning('请填写完整信息');
            return;
        }
        setSaving(true);
        const ok = reset
            ? await resetUserPassword(account.trim(), password)
            : await changePassword(account, password);
        setSaving(false);
        if (ok) {
            close();
            Toast.success('密码已更新，该账号需重新登录');
        }
    }

    return (
        <View style={{ flexDirection: 'row', padding: 12 }}>
            <Button transparent onPress={() => setMode('self')}>
                <Text>修改密码</Text>
            </Button>
            {admin && (
                <Button transparent onPress={() => setMode('reset')}>
                    <Text>重置用户密码</Text>
                </Button>
            )}
            <Dialog.Container visible={!!mode}>
                <Dialog.Title>
                    {reset ? '重置用户密码' : '修改密码'}
                </Dialog.Title>
                <Dialog.Description>
                    确认后该账号的所有设备都需要重新登录。
                </Dialog.Description>
                <Dialog.Input
                    value={account}
                    onChangeText={setAccount}
                    autoCapitalize="none"
                    secureTextEntry={!reset}
                    placeholder={reset ? '用户名' : '旧密码'}
                />
                <Dialog.Input
                    value={password}
                    onChangeText={setPassword}
                    autoCapitalize="none"
                    secureTextEntry
                    placeholder="新密码"
                />
                <Dialog.Button label="取消" onPress={close} />
                <Dialog.Button
                    label={saving ? '处理中…' : '确认修改'}
                    onPress={submit}
                />
            </Dialog.Container>
        </View>
    );
}
