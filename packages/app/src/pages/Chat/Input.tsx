import { ThemedTextInput as TextInput, ThemedText as Text } from '../../components/ThemedText';
import { useAppTheme, useThemedStyles } from '../../utils/theme';
import { serverUrl } from '../../config';
import CodeComposer from './CodeComposer';
import { insertChatText } from '../../../../utils/insertChatText';
import { commandSuggestions } from '../../../../utils/chatCommands';
import { Group } from '../../types/redux';
import MusicIcon from '../../components/MusicIcon';
import React, { useRef, useState } from 'react';
import { StyleSheet, View, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { GlassView } from '../../components/PageContainer';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { File as LocalFile } from 'expo-file-system';
import { Actions } from '../../navigation';
import action from '../../state/action';
import fetch from '../../utils/fetch';
import { useIsLogin, useStore, useUser } from '../../hooks/useStore';
import { Message } from '../../types/redux';
import retryFile from '../../utils/retryFile';
import uploadFile from '../../utils/uploadFile';
import waitForSession from '../../utils/waitForSession';
import Toast from '../../components/Toast';
import ExpressionPanel from './ExpressionPanel';
import { useMusic } from '../../modules/Music/MusicSession';

const drafts = new Map<string, string>();
export type ComposerHandle = { mention: (username: string) => void };
export default function Input({ composer }: { composer: React.Ref<ComposerHandle> }) {
    const theme = useAppTheme(); const styles = useThemedStyles(baseStyles);

    const keyboardVisible = useKeyboardState(state => state.isVisible);
    const isLogin = useIsLogin();
    const user = useUser();
    const { focus, linkmans } = useStore();
    const [showCode, setShowCode] = useState(false);
    const music = useMusic();
    const draftKey = `${user?._id}:${focus}`;
    const [message, setMessage] = useState(drafts.get(draftKey) || '');
    const [showExpression, setShowExpression] = useState(false);
    const selection = useRef({ start: message.length, end: message.length });
    const [insertedCursor, setInsertedCursor] = useState<{ position: number } | null>(null);
    const input = useRef<TextInput>(null);
    const draft = useRef(message);
    const pickingFile = useRef(false);
    const identity = useRef({ focus, userId: user?._id });
    identity.current = { focus, userId: user?._id };
    function change(value: string) { draft.current = value; setMessage(value); if (value) drafts.set(draftKey, value); else drafts.delete(draftKey); }
    function local(type: string, content: string, target = focus) {
        const id = `${target}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        action.addLinkmanMessage(target, { _id: id, requestId: id, type, content, createTime: Date.now(),
            from: { _id: user._id, username: user.username, avatar: user.avatar, tag: user.tag, tagStyle: user.tagStyle },
            to: target, loading: true });
        return id;
    }
    async function send(id: string, type: string, content: string, target = focus) {
        const sender = user._id;
        if (type === 'image') action.updateSelfMessage(target, id, { content } as Message);
        try { await waitForSession(sender); } catch (error) { action.updateSelfMessage(target, id, { loading: false, failed: true, error: error instanceof Error ? error.message : '连接未恢复' } as Message); return; }
        const [err, result] = await fetch<Message & { additionalMessages?: Message[] }>('sendMessage', {
            to: target, type, content, requestId: id,
        }, { timeout: type === 'text' && (/^\/\s*pixiv\b/i.test(content) || /https:\/\/i\.pximg\.net\//i.test(content)) ? 180000 : 30000 });
        if (sender !== identity.current.userId) return;
        if (err || !result) {
            action.updateSelfMessage(target, id, { loading: false, failed: true, error: err || '服务器未返回消息确认' } as Message); return;
        }
        const { additionalMessages = [], ...first } = result;
        action.updateSelfMessage(target, id, { ...first, loading: false, failed: false, error: '', statusText: '' });
        additionalMessages.forEach((item) => action.addLinkmanMessage(target, item));
    }
    function submit() {
        let value = draft.current.trim();
        if (!value || !isLogin || !focus) return;
        change(''); setShowExpression(false);
        if (/^\/music(?:\s|$)/i.test(value)) value = music.command(value);
        let groupId = '';
        try { const url = new URL(value); if (url.origin === serverUrl) groupId = /^\/invite\/group\/([a-f0-9]{24})$/i.exec(url.pathname)?.[1] || ''; } catch { /* Plain chat text. */ }
        if (groupId) void send(local('inviteV2', JSON.stringify({ inviterName: user.username, group: groupId, groupName: '群组' })), 'inviteV2', groupId);
        else void send(local('text', value), 'text', value);
    }
    function sendExpression(url: string) { void send(local('image', url), 'image', url); }
    async function pick(camera: boolean) {
        const target = focus;
        const sender = user._id;
        let id: string | undefined;
        try {
            if (camera) {
                const permission = await ImagePicker.requestCameraPermissionsAsync();
                if (!permission.granted) { Alert.alert('需要相机权限才能拍照'); return; }
            }
            const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.9 };
            const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
            if (result.canceled || sender !== identity.current.userId) return;
            const image = result.assets[0];
            if (!image?.base64) throw new Error('未能读取图片');
            id = local('image', `${image.uri}?width=${image.width}&height=${image.height}`, target);
            const url = await uploadFile(image.base64, `ImageMessage/${sender}_${Date.now()}`, true);
            if (sender !== identity.current.userId) return;
            await send(id, 'image', `${url}${url.includes('?') ? '&' : '?'}width=${image.width}&height=${image.height}`, target);
        } catch (error) {
            Toast.danger(error instanceof Error ? error.message : '图片发送失败');
            if (id && sender === identity.current.userId) action.updateSelfMessage(target, id, { loading: false, failed: true } as Message);
        }
    }
    async function pickFile() {
        if (pickingFile.current) return;
        pickingFile.current = true;
        const target = focus; const sender = user._id;
        let id: string | undefined;
        let stage = '选择文件';
        try {
            const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
            if (result.canceled || sender !== identity.current.userId) return;
            const file = result.assets[0];
            if (!file?.uri) throw new Error('未能取得文件，请重新选择');
            stage = '读取文件';
            const localFile = new LocalFile(file.uri);
            const size = localFile.size;
            if (!localFile.exists || !Number.isFinite(size) || size < 0) throw new Error('无法读取文件，请先将文件下载到手机');
            if (size > 30 * 1024 * 1024) throw new Error('请选择不超过 30 MB 的文件');
            const filename = file.name || localFile.name || '附件.bin';
            const ext = (/\.([a-z0-9]{1,16})$/i.exec(filename)?.[1] || 'bin').toLowerCase();
            const details = { filename, size, ext };
            id = local('file', JSON.stringify(details), target);
            action.updateSelfMessage(target, id, { localFileUri: file.uri } as Message);
            await retryFile({ _id: id, requestId: id, type: 'file', content: JSON.stringify(details), createTime: Date.now(), to: target, from: user, localFileUri: file.uri } as Message);
        } catch (error) {
            const reason = `${stage}失败：${error instanceof Error ? error.message : String(error)}`;
            Alert.alert('文件发送失败', reason);
            if (id && sender === identity.current.userId) action.updateSelfMessage(target, id, { loading: false, failed: true, error: reason } as Message);
        } finally { pickingFile.current = false; }
    }
    function insert(value: string) {
        const next = insertChatText(draft.current, selection.current.start, selection.current.end, value);
        if (!next) {
            Toast.warning('消息最多可输入 2048 个字符');
            return;
        }
        change(next.value);
        selection.current = { start: next.cursor, end: next.cursor };
        setInsertedCursor({ position: next.cursor });
    }
    React.useLayoutEffect(() => {
        if (insertedCursor) input.current?.setSelection(insertedCursor.position, insertedCursor.position);
    }, [insertedCursor]);
    React.useImperativeHandle(composer, () => ({
        mention(username: string) {
            insert(`@${username} `);
            input.current?.focus();
        },
    }));
    const hints = commandSuggestions(message.toLowerCase());
    const mention = /(?:^|\s)@([^\s@]*)$/.exec(message);
    const members = (linkmans.find((room) => room._id === focus) as Group)?.members || [];
    return <SafeAreaView edges={keyboardVisible ? ['left', 'right'] : ['bottom', 'left', 'right']} style={[styles.container, { backgroundColor: theme.navigation, borderColor: theme.border }]}>
        {mention && <View style={styles.hints}>{members.filter(m => m.user._id !== user?._id && m.user.username.startsWith(mention[1])).slice(0, 5).map(m => <TouchableOpacity key={m._id} onPress={() => { change(message.slice(0, message.lastIndexOf('@')) + '@' + m.user.username + ' '); input.current?.focus(); }} style={{ padding: 10 }}><Text style={{ color: theme.text }}>@{m.user.username}</Text></TouchableOpacity>)}</View>}
        {showCode && <CodeComposer close={() => setShowCode(false)} send={(value) => { setShowCode(false); void send(local('code', value), 'code', value); }} />}
        {!!hints.length && <GlassView intensity={35} tint={theme.dark ? "dark" : "light"} style={styles.hints}><ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 150 }}>{hints.map(({ value: cmd, description: help }) => <TouchableOpacity key={cmd} onPress={() => { change(cmd); input.current?.focus(); }} style={{ padding: 8 }}><Text style={{ color: theme.text }}><Text style={{ fontWeight: '600' }}>{cmd}</Text>  {help}</Text></TouchableOpacity>)}</ScrollView></GlassView>}
        {isLogin ? <>
            <View style={{ flexDirection: 'row', padding: 8 }}><TextInput ref={input} value={message} onChangeText={change} onSubmitEditing={submit} onSelectionChange={(e) => { selection.current = e.nativeEvent.selection; }} selectionColor={theme.accent} keyboardAppearance={theme.dark ? "dark" : "light"} style={[styles.input, { backgroundColor: theme.input, color: theme.text, borderWidth: 1, borderColor: theme.border }]}  autoCapitalize="none" autoCorrect={false} returnKeyType="send" submitBehavior="submit" maxLength={2048} onFocus={() => { setShowExpression(false); }} /><TouchableOpacity accessibilityLabel="发送消息" onPress={submit} style={{ padding: 11, marginLeft: 8, backgroundColor: theme.accent, borderRadius: 15 }}><Ionicons name="send" size={21} color={theme.onAccent} /></TouchableOpacity></View>
            <View style={styles.tools}>{([
                ['musical-notes-outline', () => music.open()],
                ['happy-outline', () => { input.current?.blur(); setShowExpression(!showExpression); }],
                ['image-outline', () => pick(false)], ['camera-outline', () => pick(true)], ['attach-outline', pickFile], ['code-slash-outline', () => setShowCode(true)],
            ] as const).map(([icon, press]) => <TouchableOpacity key={icon} accessibilityLabel={icon} onPress={press} style={{ padding: 9, flex: 1, alignItems: 'center' }}>{icon === 'musical-notes-outline' ? <MusicIcon size={25} /> : <Ionicons name={icon} size={23} color={theme.color('#7b8dad')} />}</TouchableOpacity>)}</View>
            {showExpression && <ExpressionPanel insert={(name) => insert(`#(${name})`)} send={sendExpression} />}
        </> : <TouchableOpacity onPress={() => Actions.login()} style={{ padding: 16 }}><Text style={{ color: theme.text }}>登录 / 注册，参与聊天</Text></TouchableOpacity>}
    </SafeAreaView>;
}
const baseStyles = StyleSheet.create({
    container: { backgroundColor: '#f8faffb8', borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, borderColor: '#ffffffc9' },
    input: { flex: 1, minHeight: 43, paddingHorizontal: 13, backgroundColor: '#ffffffd6', borderRadius: 15, color: '#24314a' },
    tools: { flexDirection: 'row', paddingHorizontal: 10 },
    hints: { overflow: 'hidden', backgroundColor: '#ffffff66', borderRadius: 18, marginHorizontal: 8, marginTop: 8, borderWidth: 1, borderColor: '#ffffff99' },
});
