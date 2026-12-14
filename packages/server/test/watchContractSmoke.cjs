const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { io } = require('socket.io-client');

const fiora = 'http://127.0.0.1:9200';
const watch = 'http://127.0.0.1:9300';

function rpc(socket, event, data) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`${event} timed out`)), 10000);
        socket.emit(event, data, (result) => {
            clearTimeout(timeout);
            if (typeof result === 'string') reject(new Error(`${event}: ${result}`));
            else resolve(result);
        });
    });
}

async function watchRequest(path, { body, cookie, room } = {}) {
    const response = await fetch(watch + path, {
        method: body ? 'POST' : 'GET',
        signal: AbortSignal.timeout(12000),
        headers: {
            Origin: watch,
            'Content-Type': 'application/json',
            'X-Watch-Request': '1',
            ...(cookie ? { Cookie: cookie } : {}),
            ...(room ? { 'X-Watch-Room': room } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    assert.ok(response.ok, `${path} returned ${response.status}: ${result.error}`);
    return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function main() {
    for (let attempt = 0; ; attempt++) {
        try {
            await watchRequest('/health');
            break;
        } catch (error) {
            if (attempt === 29) throw error;
            await delay(1000);
        }
    }

    const socket = io(fiora, { transports: ['websocket'], reconnection: false, autoConnect: false });
    try {
        await new Promise((resolve, reject) => {
            socket.once('connect', resolve);
            socket.once('connect_error', reject);
            socket.connect();
        });
        const user = await rpc(socket, 'register', {
            username: `watch${randomUUID().slice(0, 8)}`,
            password: randomUUID(),
            inviteCode: process.env.InviteCode,
            os: 'Linux', browser: 'CI', environment: 'web',
        });
        assert.equal(user.isTemporary, false);
        const room = user.groups[0]._id;
        // Exercise both registration paths against the same real MongoDB and chat server.
        const pending = io(fiora, { transports: ['websocket'], reconnection: false });
        try {
            const guest = await rpc(pending, 'register', {
                username: `temp${randomUUID().slice(0, 8)}`, password: randomUUID(),
                os: 'Linux', browser: 'CI', environment: 'web',
            });
            assert.equal(guest.isTemporary, true);
            assert.equal(guest.groups.length, 1);
            const waiting = guest.groups[0]._id;
            assert.notEqual(waiting, room);
            assert.equal((await rpc(pending, 'sendMessage', { to: waiting, type: 'text', content: 'waiting' })).to, waiting);
            await assert.rejects(rpc(pending, 'joinGroup', { groupId: room }), /临时用户/);
            await assert.rejects(rpc(pending, 'getLinkmansLastMessagesV2', { linkmans: [room] }), /临时用户/);
            await assert.rejects(rpc(pending, 'addFriend', { userId: user._id }), /临时用户/);
            await assert.rejects(rpc(socket, 'addFriend', { userId: guest._id }), /尚未通过/);
            await assert.rejects(rpc(socket, 'approveTemporaryUser', { userId: guest._id }), /管理员/);
        } finally {
            pending.disconnect();
        }
        const inviteRequest = { to: room, type: 'text', content: '/watch', requestId: randomUUID() };
        const invitation = await rpc(socket, 'sendMessage', inviteRequest);
        assert.equal((await rpc(socket, 'sendMessage', inviteRequest))._id, invitation._id);
        assert.equal(invitation.type, 'system');
        assert.equal(JSON.parse(invitation.content).command, 'watch');

        const entry = await rpc(socket, 'watchJoin', { roomId: room });
        const url = new URL(entry.url);
        assert.equal(url.origin, watch);
        const ticket = new URLSearchParams(url.hash.slice(1)).get('ticket');
        assert.ok(ticket);
        const session = await watchRequest('/api/session', { body: { ticket } });
        assert.equal(session.result.room, room);
        assert.ok(session.cookie);

        const content = 'Fiora Watch round trip';
        const options = { cookie: session.cookie, room };
        const body = { content, requestId: randomUUID() };
        const comment = await watchRequest('/api/chat', { ...options, body });
        const retried = await watchRequest('/api/chat', { ...options, body });
        assert.equal(retried.result.id, comment.result.id);
        const history = await rpc(socket, 'getLinkmanHistoryMessages', { linkmanId: room, existCount: 0 });
        const matching = history.filter(message => message.content === content);
        assert.equal(matching.length, 1);
        assert.equal(matching[0]._id, comment.result.id);
        const chat = await watchRequest('/api/chat', options);
        assert.ok(chat.result.messages.some(message => message.id === comment.result.id && message.user.id === user._id));
        const snapshot = await watchRequest('/api/chat?revision=', options);
        assert.match(snapshot.result.revision, /^[a-f0-9]{64}$/);
        assert.ok(snapshot.result.messages.some(message => message.id === comment.result.id && message.user.id === user._id));
        const poll = '/api/chat?revision=' + snapshot.result.revision;
        const cached = await watchRequest(poll, options);
        assert.deepEqual(cached.result, { revision: snapshot.result.revision, unchanged: true });
        await rpc(socket, 'deleteMessage', { messageId: comment.result.id });
        const afterDelete = await watchRequest(poll, options);
        assert.notEqual(afterDelete.result.revision, snapshot.result.revision);
        assert.ok(afterDelete.result.messages.some(message => message.id === comment.result.id && message.deleted && !message.content));
    } finally {
        socket.disconnect();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
