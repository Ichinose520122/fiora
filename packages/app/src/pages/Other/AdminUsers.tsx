import React, { useEffect, useRef, useState } from 'react';
import { Alert, View, TouchableOpacity, StyleSheet } from 'react-native';
import { AdminUsersPage, formatAccountTime } from '../../../../utils/adminUsers';
import { ThemedText as Text, ThemedTextInput as TextInput } from '../../components/ThemedText';
import { useAppTheme } from '../../utils/theme';
import { useIsAdmin, useStore, useUser } from '../../hooks/useStore';
import fetch from '../../utils/fetch';

export default function AdminUsers({ revision = 0 }: { revision?: number }) {
    const theme = useAppTheme();
    const { connect } = useStore();
    const user = useUser();
    const isAdmin = useIsAdmin();
    const [keyword, setKeyword] = useState('');
    const [query, setQuery] = useState({ keyword: '', page: 1, refresh: 0, pending: false });
    const [approving, setApproving] = useState('');
    const [result, setResult] = useState<AdminUsersPage>();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const version = useRef(0);
    async function approve(userId: string) {
        if (approving) return;
        setApproving(userId);
        try {
            const [err, data] = await fetch<{ userId: string }>('approveTemporaryUser', { userId }, { toast: false });
            if (err || data?.userId !== userId) {
                setError(err || '认证失败，请刷新后重试');
                return;
            }
            setQuery(previous => ({ ...previous, refresh: previous.refresh + 1 }));
        } catch {
            setError('未能确认认证结果，请刷新列表');
        } finally {
            setApproving('');
        }
    }

    useEffect(() => {
        const request = ++version.current;
        setError('');
        if (!connect || !isAdmin) { setResult(undefined); setLoading(false); return; }
        setLoading(true);
        fetch<AdminUsersPage>('getAdminUsers', { keyword: query.keyword, page: query.page, pending: query.pending }, { toast: false })
            .then(([err, data]) => {
                if (version.current !== request) return;
                setResult(err ? undefined : data || undefined);
                setError(err || (!data ? '服务器未返回账号列表' : ''));
            })
            .catch(() => {
                if (version.current !== request) return;
                setResult(undefined);
                setError('读取失败，请重试');
            })
            .finally(() => { if (version.current === request) setLoading(false); });
        return () => { version.current += 1; };
    }, [query, revision, connect, isAdmin, user?._id]);
    const disabled = loading || !connect || !isAdmin;
    const button = (title: string, onPress: () => void, unavailable = false) => <TouchableOpacity accessibilityRole="button" disabled={disabled || unavailable} onPress={onPress} style={[styles.button, { backgroundColor: theme.input, borderColor: theme.border, opacity: disabled || unavailable ? 0.45 : 1 }]}><Text style={{ color: theme.text }}>{title}</Text></TouchableOpacity>;
    const search = () => setQuery({ ...query, keyword: keyword.trim(), page: 1, refresh: query.refresh + 1 });
    if (!isAdmin) return null;
    return <View style={styles.content}>
        <Text style={[styles.title, { color: theme.text }]}>{query.pending ? '待认证' : '全部账号'}{result ? ` · ${result.total}` : ''}</Text>
        <Text style={styles.hint}>最近登录包含自动登录和重连，按本机时间显示；暂无记录表示未登录或历史记录缺失。</Text>
        <TextInput accessibilityLabel="搜索用户名" placeholder="搜索用户名" placeholderTextColor={theme.color('#8a95aa')} value={keyword} maxLength={64} onChangeText={setKeyword} autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => { if (!disabled) search(); }} style={[styles.input, { backgroundColor: theme.input, color: theme.text, borderColor: theme.border }]} />
        <View style={styles.actions}>
            {button(query.pending ? '全部账号' : '只看待认证', () => setQuery({ ...query, page: 1, pending: !query.pending }))}
            {button('搜索', search)}{button(loading && result ? '刷新中…' : '刷新', () => setQuery({ ...query, refresh: query.refresh + 1 }))}</View>
        {loading && !result && <Text style={styles.hint}>正在读取账号…</Text>}
        {!!error && <Text accessibilityRole="alert">{error}</Text>}
        {!connect && <Text style={styles.hint}>连接恢复后自动刷新账号列表</Text>}
        {result?.users.map((account) => <View key={account._id} style={[styles.row, { borderColor: theme.border }]}>
            <Text selectable style={[styles.name, { color: theme.text }]}>{account.username} · {account.isTemporary ? '临时用户' : account.isAdmin ? '管理员' : '正式成员'}</Text>
            {account.isTemporary && button(approving === account._id ? '认证中…' : '通过认证', () => {
                Alert.alert('认证为正式成员', `确认让「${account.username}」退出临时组并加入默认群？`, [
                    { text: '取消', style: 'cancel' },
                    { text: '通过认证', onPress: () => { void approve(account._id); } },
                ]);
            }, !!approving)}
            <Text>最近登录：{formatAccountTime(account.lastLoginTime)}</Text>
            <Text style={styles.hint}>注册时间：{formatAccountTime(account.createTime)}</Text>
        </View>)}
        {result && <>
            {!result.users.length && <Text style={styles.hint}>没有匹配的账号</Text>}
            <Text style={styles.hint}>第 {result.page} / {result.pages} 页 · 共 {result.total} 个</Text>
            <View style={styles.actions}>
                {button('上一页', () => setQuery({ ...query, page: result.page - 1 }), result.page <= 1)}
                {button('下一页', () => setQuery({ ...query, page: result.page + 1 }), result.page >= result.pages)}
            </View>
        </>}
    </View>;
}

const styles = StyleSheet.create({
    content: { gap: 12 }, title: { fontSize: 17, fontWeight: '600' },
    hint: { fontSize: 12, lineHeight: 19, opacity: 0.7 },
    input: { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, borderWidth: 1 },
    row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 6 },
    name: { fontSize: 14, fontWeight: '600' },
});
