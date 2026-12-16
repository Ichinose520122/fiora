import React, { useState } from 'react';
import { Alert, StyleSheet, TextInput } from 'react-native';
import { Button, Text, View, Toast } from 'native-base';
import fetch from '../../utils/fetch';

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
        setBusy(true);
        const [error] = await fetch('approveTemporaryUser', {
            userId: user._id,
        });
        if (!error)
            Toast.show({
                text: user.username + ' 已通过认证',
                type: 'success',
            });
        await refresh(result?.page || 1);
    }

    function confirm(user: PendingUser) {
        Alert.alert(
            '通过认证',
            '确认让「' + user.username + '」退出临时组并加入休息室？',
            [
                { text: '取消', style: 'cancel' },
                { text: '通过认证', onPress: () => approve(user) },
            ],
        );
    }

    return (
        <View style={{ padding: 12 }}>
            <View style={styles.row}>
                <TextInput
                    style={{ flex: 1, padding: 8 }}
                    value={keyword}
                    placeholder="待认证用户名"
                    autoCapitalize="none"
                    onChangeText={setKeyword}
                    onSubmitEditing={() => load()}
                />
                <Button small disabled={busy} onPress={() => load()}>
                    <Text>{keyword ? '搜索' : '查看待认证账号'}</Text>
                </Button>
            </View>
            {result && <Text>待认证账号 {result.total} 个</Text>}
            {result?.users.map((user) => (
                <View key={user._id} style={styles.row}>
                    <View style={{ flex: 1 }}>
                        <Text>{user.username}</Text>
                        <Text style={{ fontSize: 12 }}>
                            {new Date(user.createTime).toLocaleString()}
                        </Text>
                    </View>
                    <Button small disabled={busy} onPress={() => confirm(user)}>
                        <Text>通过认证</Text>
                    </Button>
                </View>
            ))}
            {result && result.pages > 1 && (
                <View style={styles.row}>
                    <Button
                        small
                        disabled={busy || result.page === 1}
                        onPress={() => load(result.page - 1)}
                    >
                        <Text>上一页</Text>
                    </Button>
                    <Text>
                        {result.page} / {result.pages}
                    </Text>
                    <Button
                        small
                        disabled={busy || result.page === result.pages}
                        onPress={() => load(result.page + 1)}
                    >
                        <Text>下一页</Text>
                    </Button>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 6,
    },
});
