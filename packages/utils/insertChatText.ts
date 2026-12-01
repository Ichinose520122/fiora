export function insertChatText(draft: string, start: number, end: number, text: string) {
    const from = Math.max(0, Math.min(start, draft.length));
    const to = Math.max(from, Math.min(end, draft.length));
    const value = draft.slice(0, from) + text + draft.slice(to);
    if (value.length > 2048) return null;
    return { value, cursor: from + text.length };
}
