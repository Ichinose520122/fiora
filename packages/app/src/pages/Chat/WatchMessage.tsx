import React, { useState } from 'react';
import { View, Image, Linking, TouchableOpacity } from 'react-native';
import { ThemedText as Text } from '../../components/ThemedText';
import { useAppTheme } from '../../utils/theme';
import fetch from '../../utils/fetch';
import Toast from '../../components/Toast';

export default function WatchMessage({ roomId, content }: { roomId: string; content: string }) {
    const theme = useAppTheme();
    const [pending, setPending] = useState(false);
    const [failedCover, setFailedCover] = useState('');
    let invitation: { source?: string; title?: string; cover?: string } = {};
    try { invitation = JSON.parse(content) || {}; } catch { /* Legacy invitation. */ }
    const title = typeof invitation.title === 'string' && invitation.title.trim() ? invitation.title.trim() : '放映室';
    let cover = '';
    try {
        const url = new URL(invitation.cover || '');
        if (url.protocol === 'https:' && !url.username && !url.password) cover = url.href;
    } catch { /* Cover is optional. */ }
    async function join() {
        if (pending) return;
        setPending(true);
        try {
            const source = invitation.source || '';
            const [error, result] = await fetch<{ url: string }>('watchJoin', { roomId, source });
            if (!error && result) await Linking.openURL(result.url);
        } catch { Toast.danger('放映室暂时无法打开，请重试'); }
        finally { setPending(false); }
    }
    return <TouchableOpacity disabled={pending} onPress={join} accessibilityState={{ busy: pending, disabled: pending }} accessibilityRole="button" accessibilityLabel={`${title}，进入放映室`}
        style={{ flexDirection: 'row', width: 310, maxWidth: '100%', borderRadius: 14, overflow: 'hidden', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, opacity: pending ? .65 : 1 }}>
        {cover && failedCover !== cover ? <Image source={{ uri: cover }} style={{ width: 88, height: 128 }} resizeMode="cover" onError={() => setFailedCover(cover)} /> : <View style={{ width: 68, minHeight: 104, backgroundColor: theme.soft, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 30, color: theme.accent }}>◐</Text></View>}
        <View style={{ flex: 1, padding: 17, justifyContent: 'center' }}><Text style={{ fontSize: 14, fontWeight: '600', color: theme.text, lineHeight: 22 }}>{title}</Text>
            <Text style={{ color: theme.accent, marginTop: 8 }}>{pending ? '正在进入…' : '进入放映室'}</Text>
        </View>
    </TouchableOpacity>;
}
